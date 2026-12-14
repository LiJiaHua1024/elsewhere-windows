<div align="center">

# Elsewhere Windows

去「**别的地方**」玩，不要耽误 AGI 训练 —— Elsewhere 0.8.0 的 Windows 10 / 11 桌面客户端

<p>
  <img src="docs/assets/go-play-elsewhere.jpg" alt="去别的地方玩，不要耽误 AGI 训练" width="420" />
</p>

[![Release](https://img.shields.io/github/v/release/nakanotoyuta15/elsewhere-windows?style=flat-square&color=2563eb&label=Release)](https://github.com/nakanotoyuta15/elsewhere-windows/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D4?style=flat-square&logo=windows&logoColor=white)](https://github.com/nakanotoyuta15/elsewhere-windows/releases/latest)
[![License](https://img.shields.io/badge/License-GPL%20v3-blue?style=flat-square)](LICENSE)

<br />

[**📥 下载安装包**](https://github.com/nakanotoyuta15/elsewhere-windows/releases/latest) · [**📖 中文使用指南**](docs/WINDOWS-USER-GUIDE.md) · [**设计原则**](docs/PRINCIPLES.md) · [**反馈问题**](https://github.com/nakanotoyuta15/elsewhere-windows/issues)

</div>

---

**Elsewhere Windows** 是基于开源项目 [LiJiaHua1024/deepseek-elsewhere](https://github.com/LiJiaHua1024/deepseek-elsewhere)（`v0.8.0` / `versionCode 13`，演进自 [deepseek-app-replica](https://github.com/LiJiaHua1024/deepseek-app-replica)）移植的 Windows 桌面客户端，由 **平沢十五** 维护。（同时感谢LiJiaHua1024大佬的鼎力支持，没有TA的开源贡献，也就没有现在这个Windos版的大肥鱼demo）

它保留了原版纯粹、克制的聊天体验，完全**本地优先**，无需自建服务器：直接使用个人 API Key 或兼容端点，并复用原版 WebDAV / S3 / GitHub 端到端加密同步协议，与 Android 端共用同一同步通道。

## Windows 版特性

- **安全桌面容器**：基于 Electron 43.3.0，启用 `sandbox`、`contextIsolation` 与 `webSecurity`，页面固定 `app://elsewhere/index.html` origin，升级重装不丢本地 IndexedDB 数据。
- **Windows DPAPI 凭据保护**：API Key 与云同步凭据通过 Electron `safeStorage` + Windows DPAPI 加密保存在 `%APPDATA%\Elsewhere\credentials.dpapi`，加密不可用时拒绝明文降级。
- **端到端加密双向同步**：完整复用原版 WebDAV / S3 / GitHub 同步引擎与 `xchacha20-poly1305` 加密格式，支持聊天记录、置顶、图片/文档附件与偏好设置同步。
- **桌面交互体验**：支持图片与文本附件弹窗预览及另存、深浅色主题同步，以及常用快捷键（`Ctrl+N` 新建对话、`Ctrl+F` 搜索历史、`Ctrl+,` 打开设置、`Ctrl+Shift+S` 打开云同步）。

## 下载与安装

前往 [GitHub Releases](https://github.com/nakanotoyuta15/elsewhere-windows/releases/latest) 下载最新版本（Windows 10 / 11 x64），以下两种形式任选其一即可（两者共用 `%APPDATA%\Elsewhere` 数据目录）：

- **向导式安装包（`Elsewhere-Windows-0.8.0-win.2-Setup.exe`）**：双击按向导提示安装，可自定义安装目录（如 `D:\Apps\Elsewhere`），无需管理员权限，自动创建桌面与开始菜单快捷方式。
- **免安装便携版（`Elsewhere-Windows-0.8.0-win.2-Portable.zip`）**：完整解压到常规文件夹后，双击其中的 `Elsewhere.exe` 即可运行。

> **关于安全提示**：本项目的 Release 安装包未购买商业 CA 代码签名证书（含自签名信息），在其他电脑上首次运行时 Windows SmartScreen 可能提示“未知发布者”。下载后可对照 `SHA256SUMS.txt` 核验文件完整性，确认无误后再运行；**请勿关闭系统或第三方安全防护**。

详细上手步骤与手机端同步配置说明，请阅读 [中文使用指南](docs/WINDOWS-USER-GUIDE.md)。

---

## 源码构建与测试

### 环境要求

- Node.js 22.12+（推荐 24+）
- pnpm 10+ / 12+
- Windows 10 / 11 x64（用于构建 Windows 桌面包）

### 常用命令

```powershell
# 1. 克隆仓库并安装依赖
git clone https://github.com/nakanotoyuta15/elsewhere-windows.git
cd elsewhere-windows
pnpm install

# 2. 类型检查、静态检查与自动化测试（191 项）
pnpm run type
pnpm run lint
pnpm run test

# 3. 构建前端与运行桌面开发版
pnpm run build
pnpm run desktop:dev

# 4. 打包免安装目录或 NSIS 安装包
pnpm run desktop:pack
pnpm run desktop:dist
```

---

## 项目结构

```text
├── electron/            # Electron 主进程、预加载、安全边界、DPAPI 凭据与受限网络桥
├── src/
│   ├── app/             # 应用布局、主题与桌面快捷键
│   ├── components/      # 聊天、侧栏、设置、附件预览与消息组件
│   ├── desktop/         # 渲染层桌面桥封装
│   ├── elsewhere/       # 云同步引擎、加密、多语言与同步界面
│   └── services/        # 模型接口、聊天存储与业务逻辑
├── tests/               # TypeScript 单元测试与 Electron 安全/凭据/网络测试
├── scripts/             # 桌面双端模拟加密同步验收脚本
├── docs/                # 设计原则、Windows 架构与中文使用指南
├── android/             # 保留的上游 Android 容器源码
└── package.json         # 项目与 electron-builder 打包配置
```

---

## 致谢与免责声明

- 上游项目：[LiJiaHua1024/deepseek-elsewhere](https://github.com/LiJiaHua1024/deepseek-elsewhere)（`v0.8.0`）及其前身 [deepseek-app-replica](https://github.com/LiJiaHua1024/deepseek-app-replica)。
- 本项目为独立开源客户端，非 DeepSeek 官方发布版本。项目内提及的第三方商标、标识及版权均归其各自所有者所有。

## 开源协议

本项目沿用上游的 [GNU General Public License v3.0 or later (GPL-3.0-or-later)](LICENSE) 协议开源。
