---
created: 2026-09-01
modified: 2026-12-31
tags:
  - type/article
  - topic/robotics
  - topic/ros2
  - lang/rust
  - lang/cpp
  - lang/python
---
# ROS 2 IDL 动态解析、Bridge 网关与多语言 SDK 架构设计

> [!abstract] 摘要
> 本文系统梳理 ROS 2 跨端通信架构的**两条演进路线**：
>
> 1. **路线一（通用动态反射 Bridge 网关）**：从 ROS 2 IDL（`.msg` / `.srv` / `.action`）与 OMG CDR 二进制底层讲起，拆解基于 `rosidl_typesupport_introspection_cpp` + `dlopen` + 手工 CDR 解码与原生内存对象构造的零头文件动态反射中转引擎，并结合 [`reflect-hpp`](./reflect-hpp静态反射与JSON序列化.md) 与多语言 JSON CodeGen 构建轻量强类型 SDK。
> 2. **路线二（去转码网关：Zenoh 原生 XCDR1 直传 + 单一 Rust 核心引擎）**：直面动态反射 JSON 网关在高频点云、实时语音、无线弱网与多语言一致性交付中的结构性瓶颈，完整拆解工业级替代范式——**双 Zenoh Router 物理隔离 + 防腐门面节点原生 XCDR1 直传 + 离线 Contract Bundle“一源三出” + 单一 Rust `cdylib` 核心（三会话池、`poll` 单向拉取零反向回调、两级无耦合接收缓冲、内建租约与流式资产引擎）+ 四层五语言原生 XCDR1 SDK 体系**。

---

## 一、背景与问题定义

在 ROS 2 机器人应用工程化落地时，始终存在两类彼此张力十足的架构诉求：

```mermaid
flowchart TD
    subgraph ClientLayer ["外部多语言生态与应用层"]
        Clients["Web 前端 / Android 平板 / Unity 仿真 / Python 算法 / C++ 上位机 / Java 后端"]
    end

    subgraph EdgeLayer ["接入与传输边界层（两条核心路线）"]
        R1["路线一：通用动态反射 Bridge 网关<br/>(WebSocket / HTTP / gRPC · CDR ↔ JSON)"]
        R2["路线二：Zenoh 双 Router 隔离 + XCDR1 直传<br/>(TLS / QUIC 分流 · 零二次转码 · 原生字节流)"]
    end

    subgraph RosLayer ["ROS 2 计算图与底层节点"]
        ROS2Graph["ROS 2 节点网络<br/>(Topics · Services · Actions)"]
    end

    Clients <--> R1
    Clients <--> R2
    R1 <-->|"DDS / RMW 进程间通信"| ROS2Graph
    R2 <-->|"rmw_zenoh 原生 XCDR1 直通"| ROS2Graph
```

1. **机器人端接入诉求（Gateway / Router 视角）**：
   - 希望将 ROS 2 内部的计算图（Topics / Services / Actions）安全、低开销地对外暴露，并且**不能**通过 `popen("ros2 service call ...")` 去调用低效且存在 Shell 注入风险的子进程。
   - **研发初期痛点**：系统里频繁新增自定义消息包时，希望调试/通用网关不依赖业务头文件即可动态解析任意 ROS 2 数据类型。
   - **生产规模化痛点**：当系统进入无线弱网、10Hz 点云/图像、50fps 实时语音、大文件上下传以及多客户端同时订阅场景时，传统的“动态反射 + JSON 转码网关”会迅速遇到 CPU、带宽、队头阻塞与内外安全耦合瓶颈。

2. **调用端开发诉求（多语言 SDK 视角）**：
   - 外部调用者覆盖 Rust、C++17、Python 3.8+、Java 8（含老旧企业/安卓生态）与 C#（Unity Android IL2CPP AOT）等多个运行时。
   - **痛点**：既不能让开发者面对无类型提示的裸 JSON 字典（无 IDE 补全、易拼错字段），也不能在五门语言里各写一套复杂的重连、租约、分块续传与弱网降级状态机（极易产生跨语言行为漂移）。

要真正驾驭这一演进光谱，必须先从底层厘清：**ROS 2 到底是如何定义和序列化数据的？两种路线各自解决了什么问题，又在哪些边界上发生分叉？**

---

## 二、初学者视角：ROS 2 IDL 与通信本质

### 1. 什么是 ROS 2 IDL？

IDL（Interface Definition Language，接口定义语言）是跨进程、跨机器通信的“契约”。在 ROS 2 中，主要体现为三类文本文件：

- **`.msg`（消息）**：单向数据流载荷（如 `geometry_msgs/msg/Twist.msg`）。
- **`.srv`（服务）**：双向同步请求/响应（如 `example_interfaces/srv/AddTwoInts.srv`）。
- **`.action`（动作）**：带长周期目标、反馈与最终结果的异步通信。底层并非单一通信原语，而是由 `send_goal`、`cancel_goal`、`get_result` 三个 Service 与 `feedback`、`status` 两个 Topic 组成的五元组。

### 2. 静态编译、运行时动态反射与离线契约直传

围绕同一份 `.msg` / `.srv` 定义，工程上存在三种消费范式：

- **传统静态开发模式**：`colcon build` 调用 `rosidl_generator_cpp` 生成 C++ 结构体头文件（如 `#include <std_msgs/msg/string.hpp>`），业务代码在**编译期**绑定强类型与 RMW。
- **动态反射网关模式（路线一）**：网关在编译期零业务头文件依赖，仅凭运行期收到的类型名字符串（如 `sensor_msgs/msg/LaserScan`）和二进制字节流，通过反射库还原出 JSON，或把 JSON 填入现场构造的 C++ 结构体。
- **离线契约 + 原生 XCDR1 直传模式（路线二）**：服务端不再把 CDR 转成 JSON，而是通过 `rmw_zenoh` 把 ROS 2 原生 **XCDR1（OMG Extended CDR v1）** 字节流直接送到客户端；客户端通过离线代码生成器从契约快照为各语言生成原生 XCDR1 编解码器，实现**客户端零 ROS 2 运行时依赖、热路径零 JSON 依赖、端到端零二次序列化**。

> [!note] Plain XCDR1 的二进制演进约束
> ROS 2 Humble 默认采用的 plain XCDR1 是**按字段声明顺序紧凑排列、不含字段 Tag/Length 元信息**的二进制格式。这意味着在已发布的 `.msg`/`.srv` 中插入、删除、重排或修改字段类型，都会直接破坏二进制兼容性（即便仅在末尾追加字段，新客户端也无法解码旧服务端响应）。这决定了路线二必须在接口治理上坚持“**内部自由演进 + 对外门面冻结 + 不兼容变更走新版本路径（如 `/sdk/v2/...`）**”。

---

## 三、路线一：ROS 2 运行时动态解析与通用 JSON Bridge 网关

在需要构建“零业务头文件依赖的通用调试/WebSocket 网关”时，可避开社区中已失效的 `dynmsg` 以及仅限 Jazzy+/Rolling 且强依赖 FastDDS 的 `rosidl_dynamic_typesupport`，直接基于 ROS 2 官方标准的 **`rosidl_typesupport_introspection_cpp` + 运行时 `dlopen` + 手工 CDR 解码** 实现全版本（Humble/Iron/Jazzy/Rolling）通用的动态反射引擎。

其核心实现分为四个清晰的阶段：

```mermaid
flowchart LR
    S1["1. 元数据加载<br/>(dlopen/dlsym 获取蓝图描述)"] --> S2["2. CDR 字节流解码<br/>(Topic Echo 转 JSON)"]
    S2 --> S3["3. 内存结构体双向反射<br/>(Service / Action RPC 调用)"]
    S3 --> S4["4. 系统接口目录树发现<br/>(Ament Index 扫描 share/)"]
```

### 阶段 1：动态加载 TypeSupport 元数据（获取消息“蓝图”）

ROS 2 在编译每一个包含接口的包（如 `geometry_msgs`）时，除了生成头文件外，还会编译出一个反射共享库：`lib<pkg>__rosidl_typesupport_introspection_cpp.so`。该动态库导出了一个标准符号函数，专门返回该类型的**自省元数据（Introspection Metadata）**：

```cpp
// 1. 根据类型名称拼接动态库文件名
std::string lib_name = "lib" + pkg + "__rosidl_typesupport_introspection_cpp.so";
void* handle = dlopen(lib_name.c_str(), RTLD_LAZY | RTLD_GLOBAL);

// 2. 查找标准符号导出函数
std::string sym_name = "rosidl_typesupport_introspection_cpp__get_message_type_support_handle__"
                       + pkg + "__" + kind + "__" + msg_name;
using GetTSFn = const rosidl_message_type_support_t* (*)();
GetTSFn get_ts_fn = reinterpret_cast<GetTSFn>(dlsym(handle, sym_name.c_str()));

// 3. 执行函数，拿到核心的“蓝图”结构体指针
const rosidl_message_type_support_t* ts = get_ts_fn();
const auto* members = static_cast<const rosidl_typesupport_introspection_cpp::MessageMembers*>(ts->data);
```

`MessageMembers` 本质上是 ROS 2 提供的**“结构体内存排布蓝图”**，包含：
- `member_count_`：该消息包含多少个字段。
- `members_[i].name_`：第 $i$ 个字段的名称（如 `"x"`、`"linear"`、`"header"`）。
- `members_[i].type_id_`：字段的数据类型枚举（如 `ROS_TYPE_FLOAT`、`ROS_TYPE_STRING`、`ROS_TYPE_MESSAGE` 等）。
- `members_[i].offset_`：该字段距离结构体起始内存地址的**字节偏移量（Offset）**。
- `members_[i].members_`：若该字段是嵌套消息（如 `Header`），则指向子消息的 `MessageMembers` 蓝图。
- `init_function` / `fini_function`：这块内存的构造与析构函数指针。

### 阶段 2：网络层 CDR 字节流动态解码（用于 Topic 动态监听）

当使用通用订阅器 `node->create_generic_subscription(topic, type_str, ...)` 接收数据时，底层回调收到的是 `rclcpp::SerializedMessage`，其内部存放遵循 **OMG CDR (Common Data Representation)** 规范的原始二进制流。

#### CDR / XCDR1 解码的关键细节（避坑要点）：

1. **4 字节 Encapsulation Header 与端序处理**：
   - CDR 报文的前 4 个字节是固定表示头。ROS 2 Humble 小端序 plain XCDR1 固定为 `[0x00, 0x01, 0x00, 0x00]`（Byte 1 中 `0x01` / `0x03` 表示 Little-Endian，`0x00` / `0x02` 表示 Big-Endian）。
   - 当接收到的端序与本机 CPU 架构不同时，读取多字节数值（`int16`、`uint32`、`float`、`double` 等）必须执行字节翻转。
2. **相对偏移 4 的严格内存对齐（Alignment）规则**：
   - 所有字段的自然对齐均**相对于 4 字节表示头之后的净荷起始位置（字节偏移 4）**计算：
     - `int16` / `uint16`：2 字节对齐；
     - `int32` / `uint32` / `float` / 字符串长度前缀 / 动态序列长度前缀：4 字节对齐；
     - `int64` / `uint64` / `double`：8 字节对齐。
   - 遇到未对齐位置时，流中会存在 1~7 字节 Padding，解码必须先推进游标：
     ```cpp
     auto align_offset = [&](size_t align) {
       while ((offset - 4) % align != 0 && offset < size) offset++;
     };
     ```
     *对齐计算错 1 个字节，后续全部字段都会彻底错位。*
3. **变长序列、定长数组与字符串 NUL 终止**：
   - **变长序列（Sequence，如 `int32[] data`）**：先存 4 字节无符号元素个数 $N$，随后紧跟 $N$ 个元素。工程实现中须对预分配容量设上限（如 `MAX_SEQ_PREALLOC = 4096`）并校验剩余字节数，防止畸形载荷声明超大 $N$ 触发 OOM。
   - **定长数组（Array，如 `float64[3] position`）**：流中**没有**长度前缀，直接连续读取固定个数元素。
   - **字符串（`string`）**：4 字节长度前缀**包含末尾 `0x00` NUL 终止符**（空串长度亦为 `1`，后跟 `0x00`）。
   - **空消息占位与尾随填充（Fast-CDR 惯例）**：无字段的空消息（如 `std_srvs/Empty`）在 4B 头后会补 1 字节占位 `0x00`；此外 Fast-CDR 在固定尺寸消息末尾可能附带 `0..=3` 字节对齐尾随填充（如 `SetBool_Request` 常见 3B 尾随字节），解码器应容忍合法尾随字节而非误判格式错误。
4. **JSON 调试网关的大数组截断保护**：
   - `LaserScan`、`PointCloud2` 或 `Image` 动辄数万至数百万数值，全量转 JSON 会瞬间撑爆内存与 WebSocket。调试型网关可在遍历数组时仅输出前 20 个元素并标注 `... (N items total)`，同时完整推进底层字节流 `offset` 保证后续字段对齐。

### 阶段 3：原生内存对象动态构造与 Service 调用（用于 RPC）

发送 ROS 2 Service 请求与 Topic 监听不同：底层 `rcl_send_request` 要求传入一个**在内存中真实构造好的 C++ 结构体指针**。由 JSON 现场构造合法 C++ Service Request 的完整生命周期如下：

```mermaid
flowchart TD
    Step1["1. 申请原始内存<br/>std::vector&lt;uint8_t&gt; storage(size_of_)"]
    --> Step2["2. 执行生命周期构造<br/>members-&gt;init_function(ptr, MessageInitialization::ALL)"]
    --> Step3["3. JSON 数据注入<br/>fill_struct_members(members, ptr, json_obj)<br/>(利用 offset_ 写入字段与动态数组)"]
    --> Step4["4. 发送底层请求<br/>rcl_send_request(&amp;client, ptr, &amp;seq)"]
    --> Step5["5. 等待并接收响应<br/>rcl_take_response(&amp;client, &amp;resp_id, resp_ptr)"]
    --> Step6["6. 反射读取响应为 JSON<br/>read_struct_members(resp_members, resp_ptr, json_ss)"]
    --> Step7["7. 释放堆内存<br/>members-&gt;fini_function(ptr)<br/>(析构 std::string / std::vector 堆空间)"]
```

关键注意事项：
- **必须调用 `init_function`**：原始字节数组上尚未初始化 `std::string` 与 `std::vector` 内部指针状态，直接写入必定触发段错误（Segmentation Fault）。
- **STL 容器操作委托元数据函数指针**：通过 `member.resize_function` / `member.get_function` 写入 `std::vector`，对位压缩特化的 `std::vector<bool>` 使用 `member.assign_function`。
- **必须调用 `fini_function`**：请求结束后显式析构所有嵌套 STL 容器，避免堆内存泄漏。

### 阶段 4：系统接口目录树发现（Ament Index）

网关或调试面板可通过 `ament_index_cpp` 自动扫描运行环境中安装的全部 ROS 2 接口包：

```cpp
#include <ament_index_cpp/get_packages_with_prefixes.hpp>
#include <ament_index_cpp/get_package_share_directory.hpp>

const auto packages = ament_index_cpp::get_packages_with_prefixes();
for (const auto& [pkg, prefix] : packages) {
    std::string share_dir = ament_index_cpp::get_package_share_directory(pkg);
    for (const char* sub : {"msg", "srv", "action"}) {
        std::filesystem::path dir = std::filesystem::path(share_dir) / sub;
        // 遍历提取 .msg / .srv / .action 文本定义
    }
}
```

### 3.5 复盘：动态反射 JSON Bridge 在生产环境的四大瓶颈

当这套架构从“调试/原型工具”走向“多客户端、高带宽、无线弱网的生产级机器人 SDK”时，四个结构性瓶颈会集中爆发：

1. **$O(N)$ 重复反序列化与 JSON 编码 CPU 爆炸**：典型 Bridge 为每个外部客户端分别创建 `GenericSubscription`，每帧都执行 `rmw_deserialize` + 反射遍历 + JSON 序列化。$N$ 个客户端订阅同一 10Hz 点云或高频状态时，机载 ARM CPU 与内存带宽随连接数线性膨胀；图像、点云、PCM 音频还不得不引入 Base64 膨胀或额外的二进制旁路协议。
2. **单 TCP 连接的跨业务队头阻塞（Head-of-Line Blocking）**：急停与速度控制（`cmd_vel`）、实时双向语音流、高频遥测和大体积地图/日志资产共享一条 WebSocket TCP 连接。无线丢包触发 TCP 重传时，一个大文件分块或点云包就会直接卡死控制指令与语音流。
3. **宽泛正则白名单导致内外强耦合**：早期网关常以宽泛正则暴露内部话题，缺少强契约边界与方向级权限控制；且内部节点一改消息字段，外部客户端立刻在运行时静默崩溃。
4. **多语言客户端状态机严重漂移**：如果只在 SDK 端生成 DTO，而把重连退避、控制权锁、分块断点续传、弱网丢帧淘汰等复杂状态机分别在 C++、Python、Java 8、C# 四套代码中重复实现，各语言行为必然越维护越分裂。

---

## 四、强类型 SDK 演进（初级形态）：静态反射与 JSON 契约 CodeGen

在仍采用 JSON Bridge 网关的中小规模场景下，客户端 SDK 可以通过“静态反射 + 模板代码生成”快速获得强类型体验。关于 C++ 编译期静态反射的宏展开机制，可参考同专栏深度解析：👉 **[reflect-hpp: C++14 静态反射与 JSON 序列化库](./reflect-hpp静态反射与JSON序列化.md)**。

### 1. C++ & Python SDK（基于 `reflect-hpp` + `pybind11`）

通过 `reflect-hpp` 的 `REFLECT(...)` 宏与 `nlohmann::json`，可以在编译期零运行时开销地完成 Dataclass 与 JSON 的双向映射，并复用同一遍历器几行代码接入 `pybind11`：

```cpp
#include "reflect.hpp"
#include <nlohmann/json.hpp>

struct AddTwoIntsRequest {
    int64_t a{0};
    int64_t b{0};
    REFLECT(a, b);
};

struct AddTwoIntsResponse {
    int64_t sum{0};
    REFLECT(sum);
};

template <typename ReqT, typename RespT>
RespT call_service(const std::string& srv_name, const std::string& srv_type, const ReqT& req) {
    nlohmann::json req_json;
    reflect::foreach_member(req, [&](const char* k, const auto& v) { req_json[k] = v; });

    std::string resp_raw = transport_->send(srv_name, srv_type, req_json.dump());

    RespT resp;
    auto resp_json = nlohmann::json::parse(resp_raw);
    reflect::foreach_member(resp, [&](const char* k, auto& v) {
        if (resp_json.contains(k)) v = resp_json[k].get<std::decay_t<decltype(v)>>();
    });
    return resp;
}
```

### 2. 多语言原生 JSON CodeGen 的局限

利用 Python + Jinja2 以 `.msg` / `.srv` 为唯一事实源，一次性为 C++、Python（`@dataclass`）、Java（Record/POJO + Jackson）、C#（Record + `System.Text.Json`）和 TypeScript 生成数据类，确实能避免早期写死 FFI 封送的麻烦。

但在**高实时性、跨弱网、大二进制载荷与老旧/受限运行时（如 JDK 8、Unity Android IL2CPP AOT）**场景下，纯 JSON 方案很快暴露短板：
- **运行时反射与 GC 压力**：Unity IL2CPP AOT 下动态 JSON 反射极易踩裁剪坑，高频点云/状态解析还会制造大量短命字符串对象引发 GC 卡顿。
- **二进制载荷二等公民**：`uint8[]` 点云/图像/音频在 JSON 中无法零拷贝表达，被迫引入 Base64 或两套协议。
- **协议核心无法复用**：纯 DTO 生成只解决了数据结构，没有解决最难维护的传输层、多会话分流、租约续期与流式资产状态机。

这就引出了面向生产级机器人的架构跃迁——**路线二**。

---

## 五、路线二（工业级演进）：去转码网关 —— Zenoh 双 Router 隔离与原生 XCDR1 直传

现代 ROS 2（以 Humble 及之后版本为例）已经引入官方备选 RMW **`rmw_zenoh_cpp`**。当机器人内部本身运行在 `rmw_zenoh` 之上时，一个极具颠覆性的架构机会出现了：**彻底取消独立的 `ROS <-> JSON` / `ROS <-> Protobuf` 转码网关进程，让机器人对外直接传输 ROS 2 原生 XCDR1 字节流**。

### 5.1 为什么去掉独立转码网关，却保留“双 Zenoh Router”隔离？

```mermaid
flowchart TB
    Client["多语言 SDK 客户端<br/>(单一 Rust 核心引擎)"]
    Ext["External Zenoh Router (:7448)<br/>TLS / QUIC 监听 · 关闭 adminspace/multicast/gossip<br/>default_permission: deny · 方向级 ACL · LPF · 多端 Fanout"]
    Int["Internal rmw_zenohd (仅绑 127.0.0.1:7447)<br/>服务机内 ROS 节点 · 零外网暴露 · 独立 SROS2 域"]
    Facade["ROS 2 防腐门面节点 (/sdk/*)<br/>唯一稳定对外契约 · LicenseGate · ControlLease · AssetService"]

    subgraph InternalNodes ["机内业务 ROS 2 节点（自由演进）"]
        N1["speech / audio / sensor"]
        N2["nav / slam / manipulator / perception"]
    end

    Client -->|"TLS / QUIC (CA 固定 + usrpwd 或 mTLS)"| Ext
    Ext -->|"127.0.0.1 环回 (TCP 或 SROS2 mTLS)"| Int
    Int -->|"ROS 2 原生 XCDR1 (零二次序列化)"| Facade
    Facade -->|"内部 Topics / Services / Actions"| N1
    Facade -->|"内部 Topics / Services / Actions"| N2
```

这套架构由两个核心决策共同支撑：

1. **为什么去掉独立转码 Gateway？**
   - 机器人服务端本来就需要一个防腐门面节点（ROS Facade Node），负责把内部频繁变动的算法话题/服务/Action 聚合并以稳定契约发布到 `/sdk/*`。
   - 让该门面节点发出的标准 ROS 2 XCDR1 数据包经由 Zenoh Router 直接路由到客户端，**服务端实现零额外协议转换跳数、零二次编解码拷贝**；同时自然规避了“单进程内同时链接 `rmw_zenoh_cpp` 自带无版本后缀 `libzenohc.so` 与外部 `zenoh-c`”引发的 Linux ELF 全局符号冲突。
   - **多客户端 Fanout 下沉至 External Router**：门面节点对每条遥测只序列化发布一次；多个外部客户端（主控端、Web 监控、调试台）同时订阅时，由 External Router 直接分发，彻底消除旧 Bridge 的 $O(N)$ CPU 开销。
2. **为什么必须保留“双 Router 物理隔离”（而非单 Router 对外直连）？**
   - **本质辨析**：双 Router 是两个同版本官方 Zenoh Router（Internal `rmw_zenohd` ↔ External `zenohd`）在本机环回接口上的**原生 Router-to-Router 叶子互联**，而非 `zenoh-bridge-ros2dds` 协议转换桥（不引入 DDS 发现与二次序列化）。
   - **故障域与安全域四层隔离**：
     1. *进程/端口/鉴权域隔离*：Internal 锁死在 `127.0.0.1:7447`，无需承接外网 TLS/QUIC 握手、连接风暴与多端 Fanout，避免异常慢 Wi-Fi 连接拖垮机内实时控制环路。
     2. *无自动发现叶子拓扑*：External 显式关闭 `multicast`、`gossip` 与 `adminspace`，无多跳 Mesh 环路震荡，也不连入多机云 Router（如需跨公网远控，另起本机外挂桥接 Client 按需上云，不污染单机静态 `/sdk/**` 命名空间）。
     3. *声明驱动路由 + 默认全拒 ACL*：External 仅在下游有真实订阅兴趣时向上游传播声明（同 Key 多端订阅聚合成单次 `0→1` / `1→0`），且默认 `deny`，仅精确放行 `0/sdk/**`。
     4. *ROS Graph 重建与崩溃边界清晰*：`rmw_zenoh` 的 ROS Graph 依赖 `@ros2_lv/**` 存活令牌。External Router 与外部纯 Zenoh 客户端都不是 `rmw_zenoh` 节点，且 ACL 默认阻断 `@ros2_lv/**`，因此**外部批量上下线绝不会触发机内 ROS Graph 重建风暴**。即便 External 进程发生 OOM 或被 `kill -9`，对 Internal 而言只是关闭了一个下游 `face`，机内 ROS 节点会话完全不受影响；同时因控制客户端无法续租，服务端在短 TTL 后自动触发安全停机。

> [!warning] 双 Router 的“非零耦合”边界与工程防护
> 双 Router 并非绝对零耦合：两进程仍共享宿主机 CPU/内存/内核网络栈；若 External 发生**进程假死（Hang 但 TCP 未断）**，可能经环回链路产生发送缓冲背压。生产部署需配套三道防线：① External 对外链路开启 `wait_before_close`（如 `5s`）主动踢掉长期阻塞的慢客户端；② 配置进程级 watchdog（假死及时强杀以触发内核 RST 关闭 `face`）与 cgroup 资源上限；③ 若将 Internal 也替换为独立官方 `zenohd`，须锁齐与 `rmw_zenoh_cpp` 及客户端相同的 Zenoh 版本，显式关闭 `multicast`、开启机内 `gossip`、并通过 CLI 参数 `--cfg 'adminspace/enabled:false'` 与 `--adminspace-permissions none` 强制关闭管理面（部分版本 `zenohd` 启动时会覆盖配置文件中的 `adminspace.enabled`）。

### 5.2 `rmw_zenoh` 线级协议揭秘与 6 个源码级实战避坑点

客户端绕过 `rclcpp`/`rclpy` 直接与 `rmw_zenoh` 节点互通，核心只需对齐两条极简的线级约定（以 `rmw_zenoh_cpp 0.1.11` / Zenoh `1.10.1` 为基准）：

1. **线级 Key Expression 规范**：
   ```text
   <domain_id>/<ros_path_without_leading_slash>/<dds_type_name>/TypeHashNotSupported
   ```
   例如 `ROS_DOMAIN_ID = 0` 下，`/sdk/robot_status`（类型 `api_msgs/msg/RobotStatus`）映射为：
   ```text
   0/sdk/robot_status/api_msgs::msg::dds_::RobotStatus_/TypeHashNotSupported
   ```
   *规范红线*：对外公开接口在 ROS 侧必须声明以 `/sdk/` 开头的**绝对路径**，严禁使用相对路径，避免节点命名空间（如 `<robot_name>`）导致不同机器人的线级 Key 漂移。

2. **33 字节 Attachment 紧凑二进制结构**：
   无论是 Topic `put` 还是 Service `query`/`reply`，`rmw_zenoh` 都会附带一段固定 33 字节小端 Attachment（缺少合法 XCDR1 载荷或合法 Attachment 会导致服务端 `rcl_take_request` 报错）：

   | 字节偏移 | 长度 | 类型 | 含义与工程用途 |
   | :--- | :--- | :--- | :--- |
   | `0..8` | 8 B | `int64_le` | `sequence_number`：单调递增序号，用于可靠事件去重、乱序淘汰与丢帧统计 |
   | `8..16` | 8 B | `int64_le` | `source_timestamp_ns`：源端纳秒时间戳，用于实时控制指令与遥测新鲜度判定 |
   | `16` | 1 B | `uint8` | `gid_length`：固定为 `16` |
   | `17..33` | 16 B | `uint8[16]` | `source_gid`：发布者/客户端唯一实体 GID，亦被服务端用于校验控制权租约持有者 |

在真实联调与源码审计中，有 **6 个极易踩坑的工程细节** 必须在架构设计阶段提前兜底：

- **坑点 1：`TRANSIENT_LOCAL` 话题的 `@adv/**` Verbatim Chunk 陷阱**
  `rmw_zenoh` 依靠发布者缓存与晚加入查询键 `<topic_key>/@adv/**` 实现 ROS 2 的 `TRANSIENT_LOCAL`（锁存状态）。由于 Zenoh 将 `@` 开头的分段视为 **verbatim chunk**，普通的 `0/sdk/**` 通配符**不会匹配** `@adv/**`。因此 External Router 的 ACL 生成器必须识别契约中所有 `durability: transient_local` 的话题，显式追加 `<topic_key>/@adv/**` 的 `query` / `reply` 放行规则。
- **坑点 2：绝不笼统放行 `0/sdk/**`，必须按方向与角色精细化静态 ACL**
  - **下行遥测/事件**：外部角色仅允许 `ingress` `declare_subscriber` 和 `egress` `put`，**严禁**外部 `put` 或 `declare_queryable`（防止伪造遥测）。
  - **RPC 服务**：外部角色仅允许 `ingress` `query` 和 `egress` `reply`，**严禁**外部 `declare_queryable`（防止恶意客户端抢注并劫持服务端响应）。
  - **上行控制指令（如 `/sdk/cmd_vel`）**：仅允许 `operator` 角色 `ingress` `put`，**严禁任何外部角色 `declare_subscriber`**——这一条至关重要，不仅防串流，更防止其他客户端旁路窃听控制报文 33B Attachment 中的活跃 `source_gid`！
  - **防环回误匹配内部桥接权限**：不能仅用 `interfaces: ["lo"]` 识别内部桥接主体，否则本机客户端连 `127.0.0.1:7448` 会误获内部桥接权限；应确保对外只开 `tls`/`quic`（不开明文 `tcp`），内部非加密模式用 `interfaces: ["lo"], link_protocols: ["tcp"]` 精准限定，开启 SROS2 加密后则叠加内部 Router 证书 `cert_common_names` 精确匹配。
- **坑点 3：内外双套 TLS/mTLS 隔离（Per-Endpoint `#` 参数）**
  当机内开启 SROS2 `mTLS` 时，绝不能在 External Router 全局设置 `transport.link.tls.enable_mtls: true`，否则会连带强迫对外端口 `:7448` 也要求客户端证书，导致使用 `usrpwd` 认证的外部客户端握手失败。正确做法是全局保持 `enable_mtls: false` 仅配对外设备证书，对内连接串使用 Per-Endpoint `#` 参数独立挂载内部 SROS2 凭证：
  ```json5
  connect: {
    endpoints: [
      "tls/127.0.0.1:7447#enable_mtls=true;root_ca_certificate_file=/sros_certs/ca.pem;connect_certificate_file=/sros_certs/ext_cert.pem;connect_private_key_file=/sros_certs/ext_key.pem"
    ]
  }
  ```
- **坑点 4：`qos.network` 无法降级 Service `reply` 优先级（源码级限制）**
  实测与源码核查 Zenoh 1.10.1 确认：路由器侧的 `qos.network` 覆写规则仅作用于 `Put` / `Delete` / `Query`，会明确跳过 `Response`（返回 `reply` 的 QoS 沿用客户端发起 `query` 时的 `src_qos`）。因此**不能指望 Router 规则把大文件下载服务的分块 `reply` 强行降级为 `Background`**，必须由客户端在发起资产下载 `query` 时就主动设置 `Priority::Background` 并走独立物理连接（见 §6.3 `bulk_tcp_session`）。
- **坑点 5：Router 入口 `low_pass_filter` 防畸形超大包 OOM**
  将全局 `transport.link.rx.max_message_size` 从默认 `1 GiB` 收紧至合理上限（如 `16 MiB`），同时利用 `low_pass_filter` 按前缀限制外部 `ingress` 报文尺寸（常规控制/RPC 限 `64 KiB`，大文件分块前缀限 `1 MiB`），在网络入口直接拦截畸形大包。
- **坑点 6：不对外裸露原生 ROS 2 Action 五元组与反向 `advertise_service`**
  - 内部长周期 Action 由服务端门面节点统一收敛为“启动/取消 `Service` + 进度/结果 `Topic`”，不对外暴露原生五元组，极大降低跨语言状态机复杂度（同时避免重复 Action Goal UUID 触发 `rclcpp_action` 异常退出）。
  - 历史遗留的“服务端作为 ROS Client 反向调用客户端 `advertise_service`”事件模式应彻底正向化为标准下行可靠事件 Topic + 终态查询 Service；对于存量阻塞式长耗时 Service，则在契约中声明分级 `default_timeout_ms` 并在服务端划入独立回调组与专用 Executor，严禁卡死常规短超时 RPC。

### 5.3 离线 Contract Bundle（SSOT）与“一源三出” CodeGen 管线

既然业务热路径取消了动态反射与 JSON，如何既保证强类型与多语言一致性，又不让客户端构建环境依赖庞大的 ROS 2 工具链？答案是建立**版本化、自包含、可校验的离线契约快照（Contract Bundle）**，构建“**一源三出**”工程管线：

```text
contract-bundle/                     # 服务端导出、客户端只读 vendor 快照
├── index.yaml                       # 版本、ROS 基线、类型闭包依赖、全量文件 SHA-256 摘要
├── manifest/
│   └── interfaces.yaml              # 公开 /sdk/* 接口唯一契约清单（ID/路径/原语/QoS/默认协议/超时/角色/租约域）
├── packages/                        # 保留原始 ROS 包目录与 .msg/.srv 文件，不拍平为巨型 JSON
│   ├── api_msgs/{msg,srv}/*
│   ├── geometry_msgs/msg/*
│   ├── sensor_msgs/msg/*
│   └── std_srvs/srv/*
└── golden/                          # 由真实 rclpy.serialization.serialize_message 生成的基准向量
    └── <pkg>/
        ├── <Type>.xcdr1.bin         # 标准 Little-Endian XCDR1 二进制黄金载荷
        └── <Type>.value.json        # 对应样例字段值（用于五语言编解码对称性回归）
```

> [!tip] 为什么保留原始 `packages/<pkg>/{msg,srv}/*` 而不合并成单一巨型 JSON？
> 保留原生 `.msg` / `.srv` 目录结构搭配 `index.yaml` 索引，不仅便于工程师在 Git Diff 中直观看清每一个字段的演进与注释、直接复用标准 ROS IDL 语法语义，也方便针对单个消息包做增量审计与回归。

以这份只读快照为输入，单个离线代码生成器（`sdk-codegen`）通过 **Kahn 拓扑排序**解析跨包嵌套类型依赖图，完成“**一源三出**”：

```mermaid
flowchart LR
    SSOT["服务端契约唯一事实源<br/>(sdk_contract)"] -->|"容器内导出"| Bundle["只读 Contract Bundle<br/>(index + interfaces.yaml + .msg/.srv + golden)"]
    Bundle -->|"SHA-256 & XCDR1 头校验"| Verify["完整性门禁"]
    Verify --> Codegen["单生成器多后端 (sdk-codegen)<br/>Kahn 拓扑排序 · 清单强校验"]
    Codegen -->|"输出 1：五语言契约代码"| Bindings["Rust / C++17 / Python / Java 8 / C#<br/>DTO + 原生 XCDR1 + ContractClient + 分域 TypedClient"]
    Codegen -->|"输出 2：部署安全配置"| RouterCfg["External Router JSON5<br/>(方向级 ACL / @adv/** / LPF) + SROS2 policy.xml"]
    Codegen -->|"输出 3：零 JSON 黄金运行器"| Golden["跨五语言黄金回归套件<br/>数百组真实 rclpy 向量逐字节对称比对"]
```

这一管线的关键工程红利在于**跨语言零第三方依赖 XCDR1 闭环**：
- 每门语言仅需维护一套约 **300 行、零第三方库依赖的 Little-Endian XCDR1 运行时**（C++ `cdr.hpp`、Python 标准库 `struct` 的 `cdr.py`、Java 8 小端 `ByteBuffer` 的 `CdrCodec.java`、C# `BinaryPrimitives`/`Buffer` 的 `CdrCodec.cs`、Rust `wire-xcdr1`）。
- 黄金测试运行器由生成器自动生成且本身不依赖第三方 JSON 解析库（将 `value.json` 编译期展开为各语言原生字面量断言），CI 在每次变更时强制五门语言对 `rclpy` 产出的全量黄金向量执行 **Decode → Assert Fields → Re-encode → 逐字节比对**，从根源消灭跨语言对齐或字节序漂移。

---

## 六、工业级跨语言 SDK 核心设计：单一 Rust 内核、单向拉取与四层架构

在路线一的讨论中，曾提到“JNI / P/Invoke 强绑原生动态库会导致跨平台分发与封送极度繁琐”。而在面对 C++17、Python 3.8+、Java 8、Unity Android IL2CPP（C# AOT）和 Rust 五语言一致性交付时，实践证明：**真正让 FFI 变繁琐的并不是原生动态库本身，而是“在 FFI 边界传递复杂结构体”和“跨界反向回调”**。只要把这两件事彻底切除，单一 Rust 核心 + 五语言薄绑定反而是工程维护成本最低、性能最高的最优解。

### 6.1 破除 FFI 恐惧：单一 `cdylib` + 裸字节透传 + 严格符号白名单

为什么不让五门语言各自对接官方 Zenoh 绑定？
1. **运行时版本碎片化**：官方 `zenoh-java` 1.x 要求 JDK 11+，直接把仍在大量服役的 JDK 8 拒之门外；官方 C# 绑定亦非面向 Unity Android IL2CPP AOT 交付。
2. **状态机重复维护灾难**：三会话池、UDP 阻断降级、`ControlLease` 后台续租、分块滑窗资产引擎、`rmw_zenoh` 33B Attachment 与 `@adv/**` 晚加入拉取——任何一处逻辑在四五种语言里重写，都会带来灾难性的维护成本与跨端行为不一致。

**破局设计：C11 ABI 裸 XCDR1 字节透传 + 单一 `cdylib` 双接口导出**

- **业务载荷零解析透传**：`sdk_core`（Rust）与各语言绑定之间的 C11 ABI **既不传 JSON，也不为每条消息生成 `#[repr(C)]` 嵌套结构体**，只传递最原始的三元组 `(uint32_t interface_id, const uint8_t* xcdr1_bytes, size_t len)`！Core 仅对极少数内建托管协议（如能力发现、License、控制租约、资产分块）生成 Rust 编解码器，其余上百个业务接口全部零解析直通。
- **常数级极简 ABI 表面与匿名版本脚本白名单**：无论上层 ROS 接口增长到 100 个还是 500 个，底层动态库的导出函数数量始终恒定（如 **18 个 C11 `sdk_*` 函数 + 17 个同库内置薄 Java 8 JNI 函数 = 严格 35 个导出符号**）。通过链接器匿名版本脚本（`symbols.map`）隐藏全部 Rust / Zenoh / TLS 内部符号，避免任何符号冲突，同时让 Java 8 端只需单次 `System.loadLibrary("robot_sdk_core")` 即可加载，省去额外维护第二份 C JNI 胶水库。

```c
/* 核心 C11 ABI 摘要（常数级接口面，不随业务消息数量膨胀） */
uint32_t    sdk_abi_version(void);
const char* sdk_last_error(const SdkClient* client);

int32_t sdk_client_create(const uint8_t* config_json, size_t len, SdkClient** out_client);
void    sdk_client_destroy(SdkClient* client);
int32_t sdk_client_connect(SdkClient* client);
int32_t sdk_client_disconnect(SdkClient* client);
int32_t sdk_set_routing(SdkClient* client, const uint8_t* routing_json, size_t len);

/* 单向拉取事件 + 零拷贝缓冲归还（零反向回调） */
int32_t sdk_poll(SdkClient* client, int32_t timeout_ms, SdkEvent* out_event);
void    sdk_buffer_free(SdkBufferHandle* buf_handle);

/* 三大通用原语：仅透传 (interface_id, raw_xcdr1_bytes) */
int32_t sdk_call(SdkClient* client, uint32_t iface_id, const uint8_t* req, size_t len,
                 uint64_t timeout_override_ms, uint64_t* out_req_id);
int32_t sdk_subscribe(SdkClient* client, uint32_t iface_id, const uint8_t* qos_json,
                      size_t qos_len, uint64_t* out_sub_id);
int32_t sdk_unsubscribe(SdkClient* client, uint64_t sub_id);
int32_t sdk_publish(SdkClient* client, uint32_t iface_id, const uint8_t* bytes, size_t len);

/* 内建有状态托管子系统 */
int32_t sdk_lease_acquire(SdkClient* client, uint32_t domain_mask, uint32_t priority);
int32_t sdk_lease_release(SdkClient* client, uint32_t domain_mask);
int32_t sdk_asset_download(SdkClient* client, const char* remote_uri, const char* dest_path, uint64_t* out_task_id);
int32_t sdk_asset_upload(SdkClient* client, const char* src_path, const char* remote_uri, uint64_t* out_task_id);
int32_t sdk_asset_cancel(SdkClient* client, uint64_t task_id);
```

> [!warning] FFI 生命周期与 Soundness 的五个硬核防线
> 1. **不透明单调句柄 Token**：`SdkClient*` 绝不是裸对象指针，而是进程内永不复用的单调整型 Token；所有入口通过全局句柄表查表获取 `Arc<ClientHandle>` 并持有在途操作守卫（`closing` 标记 + `active` 引用计数 + `Condvar`）。`destroy` 时先摘表、置 `closing`、广播唤醒阻塞中的 `poll` 并取消建链，待所有在途操作归零后再释放内存，彻底杜绝并发 UAF 与重复释放。
> 2. **零 Panic 跨界**：所有 `extern "C"` 与 JNI 导出函数统一用 `std::panic::catch_unwind` 包裹。
> 3. **线程局部错误快照**：`sdk_last_error` 返回当前线程独享的字符串快照，即使并发线程覆写错误或销毁客户端也不会悬挂指针。
> 4. **JNI 字符串与异常铁律**：显式转换 UTF-16 与 UTF-8（避开 JNI Modified UTF-8 对非 BMP 字符和 NUL 的坑），且绝不静默吞掉已发生的 Pending JVM Exception。
> 5. **仅在初始化/热切路由时用 JSON**：控制面配置仅在 `create` / `set_routing` 低频解析一次，数据面热路径严格零 JSON。

### 6.2 零反向回调：`poll` 单向拉取模型与两级无耦合接收缓冲

跨语言 FFI 最隐蔽的崩溃来源，往往是底层异步线程**反向回调**宿主语言运行时：
- 回调 JVM 需管理 `AttachCurrentThread` / `DetachCurrentThread`，稍有遗漏即线程泄漏或崩溃；
- 回调 Unity IL2CPP 需 `[MonoPInvokeCallback]` 静态方法且不能在后台线程触碰 Unity API，AOT 异常跨界即闪退；
- 回调 Python 需在 Rust 线程争抢 GIL，极易与主线程持有锁调用 C 函数形成死锁。

**解法：彻底消灭反向回调，全面采用单向拉取队列（`sdk_poll`）**

`sdk_core` 内部运行独立的私有 `tokio` 异步运行时，网络收包、心跳、分块下载全部在 Rust 侧异步完成并推入每个客户端实例专属的 `EventReactor`。宿主语言通过 `sdk_poll(client, timeout_ms, &out_event)` 主动拉取：

```mermaid
flowchart LR
    Caller["L2 语言绑定<br/>(C++ / Python / Java 8 / Unity C# / Rust)"] -->|"C11 ABI / 薄 JNI"| FFI["FFI 句柄表与安全边界"]
    FFI --> Reg["ContractRegistry + RoutingManifest"]
    FFI --> Lease["LeaseController<br/>(128-bit lease_gid + TTL/3 续租)"]
    FFI --> Asset["AssetEngine<br/>(滑窗并发 + CRC32 + SHA-256)"]
    FFI --> Wire["RmwZenohWireAdapter<br/>(Key 映射 + 33B Attachment)"]

    subgraph Pool ["SessionPool（互异 Session ZID）"]
        Tcp["tcp_session<br/>(常驻主连接)"]
        Quic["quic_session<br/>(按需懒建 · 受阻回退 TCP)"]
        Bulk["bulk_tcp_session<br/>(资产专用懒建 · 空闲回收 · Background)"]
    end

    Wire --> Tcp
    Wire --> Quic
    Asset --> Bulk
    Lease --> Tcp
    Lease --> Quic

    subgraph Reactor ["EventReactor（两级无耦合接收缓冲）"]
        T0["Tier 0：有界无损 FIFO<br/>(连接 / 租约 / RPC / 资产 / reliable_event / latched_state)"]
        T1a["Tier 1a：LatestValueSlot(1)<br/>(高频遥测原地原子覆盖)"]
        T1b["Tier 1b：有界时间窗环 (200ms / 16帧)<br/>(语音流仅按 33B 序号与驻留时长淘汰)"]
    end

    Tcp --> T0
    Tcp --> T1a
    Quic --> T0
    Quic --> T1b
    Bulk --> T0

    T0 --> Poll["sdk_poll (Condvar 唤醒 · 优先排空 Tier 0)"]
    T1a --> Poll
    T1b --> Poll
    Poll -->|"零拷贝 DscBufferHandle + sdk_buffer_free"| Caller
```

这套拉取与缓冲模型有五个精妙的工程设计：

1. **完美适配全部五门语言运行时**：
   - **C++17 / Java 8**：单条轻量守护 Pump 线程阻塞调用 `sdk_poll`，收到事件后分发至 `std::promise` / `CompletableFuture` 与监听器；
   - **Python 3.8+**：标准库 `ctypes` 调用 `sdk_poll` 时自动释放 GIL，完全无死锁，且可无缝桥接 `asyncio.Future`；
   - **Unity Android IL2CPP（C# AOT）**：支持双模式——既可后台线程拉取，也可直接在 **`MonoBehaviour.Update()` 主线程调用非阻塞 `sdk_poll(client, 0, &ev)`**，零跨线程切换、零反向回调！
2. **零拷贝缓冲区移交**：`OwnedEvent` 内部的 `Vec<u8>` 通过 `ManuallyDrop` 打包为 `SdkBufferHandle` 零拷贝交给语言层直接读取 `data_ptr` 切片完成 XCDR1 解码，解码后调用 `sdk_buffer_free` 归还给 Rust 分配器。
3. **`poll_epoch` 防止断连/重连竞态**：`disconnect` 会递增 `poll_epoch` 并广播中断所有在途阻塞 `poll`（断开后的阻塞 `poll` 设短上限如 `100ms` 防止后台泵空转忙等）；随后新 `connect` 携带建链前捕获的 `poll_epoch`，在锁内校验未发生新中断或永久关闭后才恢复正常等待，避免迟到的旧回调覆盖新状态。
4. **两级优先级调度彻底隔离慢消费**：`sdk_poll` **永远优先排空 Tier 0**。
   - **Tier 0（高优无损控制 FIFO）**：承载连接/降级事件、租约变更、RPC 完成/超时、资产进度/终态、`reliable_event`（按 `(sub_id, source_gid)` 隔离去重并统计序号缺口，支持源表 LRU 淘汰）与 `latched_state`；队满时返回 `QUEUE_FULL` 明确背压。
   - **Tier 1a（遥测最新值槽 `LatestValueSlot(1)`）**：点云、图像、状态等每个订阅独立持有 1 槽位，消费端掉帧或 GC 卡顿时，新帧原子覆盖旧帧并立刻释放旧内存，内存峰值严格恒定 $\le \text{订阅数} \times 1\text{ 帧}$，同时透出 `dropped_count`。
   - **Tier 1b（媒体有界时间窗环）**：语音流每个订阅维护有界环形窗口（如上限 `200ms` / `16` 帧），**不解析 XCDR1 音频体、不做声卡 20ms 播放节拍定时器**，仅依据 33B Attachment 序号与本地入队时间丢弃超龄帧，防止实时通话延迟雪崩。
5. **严禁弱网“重查风暴”**：Tier 1 遥测与语音丢帧只作为可观测性指标上报，**严禁 Core 内部因序号缺口自动发起状态查询 RPC**；仅在首次订阅、断线重连或 Tier 0 `reliable_event` 检测到事件缺口时通知上层按需校准。

### 6.3 三会话池（SessionPool）与按接口性质的 TCP / QUIC / Bulk 分流

真实无线与本机压测揭示了一个常被忽视的传输层规律：
- **本地/有线/良网大吞吐场景下**，内核态 TCP 的双端 CPU 占用显著低于用户态 UDP/QUIC（Rust `tokio + quinn + rustls` 栈）；
- **无线丢包/抖动场景下**，QUIC 的多流独立传输在抗队头阻塞、保障控制指令与实时语音低尾延迟方面优势显著。

因此，最佳实践**不是“全流量一刀切走 QUIC”**，而是 External Router 同时在同端口监听 TLS（TCP）与 QUIC（UDP），客户端 Core 内部维护**三会话池（必须使用互不相同的 Zenoh Session ZID，避免同 ZID 第二条会话被 Router 拒绝）**，并支持运行期热切换 `tcp_only` / `hybrid_by_list` / `quic_only` 策略与显式名单覆盖：

| 会话槽位 | 生命周期 | 默认协议与优先级 | 承载接口类别与隔离意义 |
| :--- | :--- | :--- | :--- |
| **`tcp_session`** | 建连时**常驻建立** | `tls://<ip>:7448` | `heavy_telemetry`（点云/图像）、`light_telemetry`、`latched_state`、`normal_rpc`、存量 `block=true` 长耗时 RPC；同时作为 QUIC 受阻的兜底回退通道 |
| **`quic_session`** | **按需懒建**（存在 QUIC 接口时建立） | `quic://<ip>:7448` | `command_stream`（`cmd_vel` / 伺服控制，高优 `Drop` 绝不重传过期指令）、`media_stream`（语音流）、`critical_rpc`（急停/租约）、`reliable_event`；握手超时（如 `1500ms`）自动降级回 `tcp_session` 并投递 Tier 0 告警 |
| **`bulk_tcp_session`** | **资产传输时懒建**，通过 RAII `BulkSessionGuard` 计数，空闲超时（如 `30s`）自动回收 | `tls://<ip>:7448`（固定 `Priority::Background`） | 专供 `AssetEngine` 大文件分块上下传。从物理连接层彻底绕过 Zenoh 1.10.1 `qos.network` 无法降级 Service `reply` 的限制，避免大文件传输阻塞主 `tcp_session` |

### 6.4 内建有状态托管子系统与安全边界

在三条物理会话之上，`sdk_core` 把多语言最难对齐的三类有状态协议直接内建进 Rust 内核：

1. **控制权租约（`ControlLease`：单令牌多域掩码）**：
   - 替代传统“基于 TCP 连接数限制单一操作员”的脆弱方案。客户端调用 `/sdk/system/control_lease` 申请控制域位掩码（如 `BASE_NAV | MANIPULATOR | PERIPHERAL`，默认 `ALL = 0xFFFF` 等价全局单锁，也支持多操作员按域协同与高优先级抢占）。
   - 服务端签发 **128-bit 高熵随机秘密 `lease_gid`** 与短 TTL（3~5s）。`LeaseController` 将 `lease_gid` 写入 `RmwZenohWireAdapter`，自动透传进全部三条会话的 33B Attachment 中，并在后台按 `TTL / 3` 自动续租；超时或被抢占即刻清空令牌并触发服务端安全停机。
   - **关键安全提醒**：`rmw_zenoh` 的 `writer_guid` / `publisher_gid` 透传的是客户端自填字段，**不可单独作为防伪造认证依据**，必须叠加 External Router `usrpwd` / `mTLS` 角色认证以及上行控制话题禁止外部订阅（阻断旁路窃听 `lease_gid`）。
2. **流式大文件资产引擎（`AssetEngine`）**：
   - 基于标准分块 Service 族（`get_meta`、`fetch_chunk`、`begin_upload`、`upload_chunk`、`complete_upload`、`abort_upload`），在独立 `bulk_tcp_session` 上以滑动窗口（2~4 块、每块 `256~512 KiB`、`Priority::Background`）并发收发。
   - 服务端与客户端均采用按偏移 **`pread` / `pwrite`** 流式读写（消除整文件加载进内存的 OOM 风险），逐块校验 CRC32、整文件校验 SHA-256、写入 `.part` 临时文件校验通过后再原子 `rename`，天然支持乱序重试与断点续传；进度事件按节流间隔上报 Tier 0。
3. **适配机器人动态 IP 现场的认证与配对边界**：
   - 局域网机器人的 IP 往往由 DHCP 动态分配，传统域名证书校验极易失效。主推方案为：每台机器人预置独立自签 **`CA:TRUE` 设备根证书**（签发本机叶证书），客户端固定该设备根 CA 并设置 `verify_name_on_connect: false`（验证整条证书链合法性而不绑定易变 IP），配合 `usrpwd` 角色凭证（`operator` / `observer` / `diag`）省去移动端分发私钥的负担；同时兼容企业统一 CA 的 `mTLS`。
   - 开发调试用的 `allow_insecure_tcp` 开关必须硬性禁止携带 `usrpwd` 或 `mTLS` 凭证在明文链路传输；机器未激活 License 时，服务端 `LicenseGate` 仅白名单放行 `/sdk/system/license_status` 与 `/sdk/system/capabilities` 两个诊断逃生接口，保障离线现场激活闭环。

### 6.5 严格的四层单向依赖架构（L0 → L1 → L2 → L3）

为了避免“底层协议、机械契约与上层业务糖混作一团”，多语言 SDK 仓库应采用严格的**四层单向依赖**：

```mermaid
flowchart TB
    App["业务应用 / 跨平台调试控制台<br/>(Desktop · Android · Unity · Web 后端)"]

    subgraph L3 ["L3 惯用业务门面层 (Facade SDK)"]
        L3All["按五门语言最佳实践独立实现 · 零第三方依赖<br/>强类型配置与凭证脱敏 · 可取消建连状态机 · 统一错误模型 · RAII 句柄 · 分域纯数据模型"]
    end

    subgraph L2 ["L2 1:1 契约引擎绑定层 (Generated Bindings)"]
        L2All["Rust (rlib, #![forbid(unsafe_code)]) · C++17 (Header-only RAII)<br/>Python 3.8+ (ctypes + asyncio) · Java 8 (同库薄 JNI) · Unity C# 7.3 (IL2CPP AOT)<br/>全自动生成 DTO + ~300L 原生 XCDR1 + ContractClient + 分域 TypedClient"]
    end

    subgraph L1 ["L1 单一核心传输引擎 (Rust cdylib)"]
        L1Core["librobot_sdk_core (35 符号白名单)<br/>三会话池 · EventReactor · RmwZenohWireAdapter · Lease · Asset"]
    end

    subgraph L0 ["L0 离线契约与工具链"]
        L0Tools["只读 Contract Bundle + sdk-codegen (五语言 + Router ACL/SROS2 + 黄金运行器)"]
    end

    App --> L3All
    L3All --> L2All
    L2All -->|"C11 ABI / 同库薄 JNI (裸 XCDR1 + poll)"| L1Core
    L0Tools -.->|"离线生成与校验"| L2All
    L0Tools -.->|"生成内建协议与路由表"| L1Core
```

各层职责与关键工程纪律：
- **L1 核心层**：严禁反向依赖任何 L2/L3 包；热路径零 JSON；全语言共享同一份动态库二进制。
- **L2 1:1 绑定层**：与服务端 `/sdk/*` 接口机械式 1:1 对齐，不夹带任何业务编排；Rust 绑定直接链接 L1 `rlib` 并强制 `#![forbid(unsafe_code)]`，其余四语言调用同一份 `cdylib`。
- **L3 业务门面层**：面向终端应用开发者，不暴露底层接口 ID 常量与 XCDR1 编解码细节，彻底拥抱每门语言的惯用范式：
  - **Rust**：`ClientConfigBuilder`、`PendingCall<T>`、`#[non_exhaustive]` 枚举与错误、RAII `Subscription` / `ControlLeaseGuard`、手写 `Debug` 强制脱敏密码与私钥为 `"<redacted>"`；
  - **Python 3.8+**：同步 `RobotClient` 与异步 `AsyncRobotClient` 双一等公民、`dataclass` 配置脱敏 `__repr__`、纯标准库打包 `py3-none-<platform>.whl`；
  - **C++17**：Header-only CMake `INTERFACE` 目标、`std::variant` 强类型配置、move-only RAII、`-Wall -Wextra -Werror` 零警告；
  - **Java 8**：纯 JDK 8 Maven 包、Fluent Builder、`CompletableFuture<T>`、`AutoCloseable`；
  - **Unity C#**：严格 C# 7.3 / IL2CPP AOT 安全 UPM 包、双泵模式（后台线程 / `Update()` 主线程 `PumpOnce`）、`IProgress` 与 `CancellationToken`。
- **L2 / L3 统一锁与生命周期铁律**：触发任何用户回调（订阅数据、连接状态、资产进度、只读流量观测钩子）或关闭底层引擎前，**必须先释放全部内部锁**并隔离用户回调抛出的异常，防止回调重入导致死锁或击穿事件泵；事件监听器与 RAII 句柄统一持有弱引用（`Weak`），杜绝引用环引发的资源泄漏。

---

## 七、架构全景对比与工程选型指南

将“传统静态/Shell 包装”、“路线一：动态反射 JSON Bridge”与“路线二：Zenoh 双 Router + 原生 XCDR1 + 单一 Rust 核心”放在同一维度横向对照：

| 对比维度 | 传统方案（静态头文件 / Shell 包装） | 路线一：动态反射 Bridge + JSON CodeGen | 路线二：Zenoh 双 Router + XCDR1 直传 + Rust 单核 |
| :--- | :--- | :--- | :--- |
| **服务端中转形态** | 强耦合 `#include` 或 `popen("ros2 ...")` | 独立转码网关进程（`introspection_cpp` + `dlopen` + CDR↔JSON） | **无独立转码网关**；防腐门面节点 + Internal/External 双 Zenoh Router 隔离 |
| **序列化与 CPU 开销** | 编译期强绑 / 子进程极慢且有注入风险 | 每连接 $O(N)$ 反序列化 + JSON 编码，大点云/图像需 Base64 或旁路 | **端到端原生 XCDR1 零转码**；多端 Fanout 在 External Router 完成，服务端 $O(1)$ |
| **弱网与流控隔离** | 无隔离 | 单 TCP 连接跨业务队头阻塞，大文件与控制指令互踩 | **三会话池（TCP / QUIC / Bulk TCP）** + 按接口名单分流 + UDP 受阻自动回退 + Tier 0/1 两级缓冲 |
| **安全与故障域隔离** | 内部拓扑全暴露 | 依赖正则白名单，难防内部话题泄漏与伪造 | Internal 锁死环回；External 默认全拒 + 方向级 ACL（含 `@adv/**`）+ `low_pass_filter` + SROS2 双保险 |
| **跨语言 SDK 交付** | 难以跨出 C++/Python | 纯原生语言生成 DTO + JSON（易分发，但状态机多端漂移、AOT/GC 压力大） | **单一 `cdylib`（35 符号白名单 + `poll` 零反向回调）+ 五语言 ~300L 原生 XCDR1 + L2/L3 分层** |
| **Schema 演进与校验** | 靠人工同步 | 网关免编译自适应，但运行期字段拼错难拦截 | 离线 Contract Bundle“一源三出” + 真实 `rclpy` 数百组 XCDR1 黄金向量逐字节回归门禁 |
| **适用场景** | 机内节点快速原型 | 通用调试工具（类似 Foxglove / 通用 CLI 监控）、Web 浏览器直连、接口极度不固定阶段 | **量产级机器人 SDK**、无线弱网遥操作、高频点云/语音/大资产并发、多语言长期一致性交付 |

### 工程选型建议

1. **何时选择路线一（动态反射 Bridge + JSON CodeGen）？**
   - 当你需要一个**面向任意未知 ROS 2 工作空间的通用调试器、在线诊断后台或 Web 可视化工具**，且并发客户端少、不涉及弱网高频实时伺服与大体积音频/点云直传时，路线一凭借“零重新编译、浏览器原生 JSON 直连、开发门槛低”依然极具价值。
2. **何时演进至路线二（Zenoh 双 Router + XCDR1 + Rust 单核多语言 SDK）？**
   - 当机器人进入**产品化与多端生态交付阶段**——需要同时稳定支撑 C++、Python、Java 8、Unity Android IL2CPP 与 Rust，面临 Wi-Fi 弱网遥控、实时语音对讲、点云/地图大文件并发以及严格的安全权限与控制权租约审计时，路线二通过“**去掉转码层、收口契约源、沉淀单核状态机、切除 FFI 反向回调**”，在性能、安全性与跨语言长期可维护性之间取得了最优工程平衡。
3. **两条路线并非绝对互斥**：
   - 在实际机器人平台上，完全可以将路线二作为**生产级主 SDK 通信底座**，同时保留一个受控的路线一轻量调试工具用于研发期临时探测任意非契约内部话题——生产稳定性与研发灵活性各司其职，互不妥协。
