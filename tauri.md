---
name: tauri-desktop-deployment
description: Expert in deploying high-performance web applications as standalone desktop apps using the Tauri framework.
triggers:
  - create tauri app
  - deploy tauri desktop
  - configure tauri build
  - tauri sidecar node
  - tauri performance optimization
  - tauri security checklist
---

# Tauri Technology Skill

## Purpose
This skill provides comprehensive instructions for transforming modern web applications into lightweight, secure, and high-performance standalone desktop applications using the **Tauri** framework (Rust-based). It focuses on lean binary sizes, multi-threaded performance, and robust security policies.

## Use Cases
- Converting existing React/Next.js/HTML/Node.js projects into desktop apps.
- Implementing cross-platform desktop functionality (File System, System Tray, Notifications).
- Optimizing for speed and minimal resource usage (Tauri apps are typically <10MB).
- Orchestrating secondary backend processes (like Node.js) as sidecars.

## Core Principles

### 1. Security-First Architecture (Allowlist)
Tauri uses a "Deny-by-Default" security model. All system APIs must be explicitly enabled in `src-tauri/tauri.conf.json`.

> [!IMPORTANT]
> Never use `all: true` in the allowlist for production. Only enable the specific features your app needs (e.g., `fs`, `shell`, `notification`).

### 2. Multi-Process Orchestration (Sidecars)
For projects requiring heavy backend logic (like Node.js, Python, or Go), use the **Sidecar** pattern.

- Place the binary/script in `src-tauri/binaries/`.
- Register it in `tauri.conf.json`:
  ```json
  "bundle": {
    "externalBin": [
      "binaries/my-backend"
    ]
  }
  ```
- Invoke from the frontend using `@tauri-apps/api/shell`.

### 3. Frontend-to-Backend Bridging (Commands)
Use Tauri Commands (`invoke`) for communication between the frontend and Rust backend.

**Rust side (`src-tauri/src/main.rs`):**
```rust
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}!", name)
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![greet])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

**Frontend side:**
```javascript
import { invoke } from '@tauri-apps/api/tauri';

async function callGreet() {
  const result = await invoke('greet', { name: 'World' });
  console.log(result);
}
```

## Performance Optimization Checklist

### Rust Backend
1. **Strip Binaries:** Use `strip = true` in `Cargo.toml`.
2. **Optimize for Size:** Use `opt-level = "z"` or `"s"`.
3. **LTO (Link Time Optimization):** Enable `lto = true`.

### Web Frontend
1. **Lazy Loading:** Dynamically import heavy components.
2. **Asset Compression:** Use modern formats (WebP for images, WOFF2 for fonts).
3. **Minimize Main Thread Logic:** Move heavy computations to a Web Worker or the Rust backend via commands.

## Node.js Sidecar (Specific Implementation)
If your application uses a Node.js server (e.g., `server.js`), you must package the Node runtime or a target binary as a sidecar.

### 1. Preparing the Binary
Bundle your Node.js script into a binary using tools like `pkg`:
```bash
pkg server.js --targets node18-win-x64 --output src-tauri/binaries/server-x86_64-pc-windows-msvc.exe
```

### 2. Configuration (`tauri.conf.json`)
```json
"bundle": {
  "active": true,
  "targets": ["msi", "nsis"],
  "identifier": "com.aiskillvault.app",
  "icon": ["icons/32x32.png", "icons/128x128.png", "icons/icon.ico"],
  "externalBin": [
    "binaries/server"
  ]
}
```

### 3. Launching from Rust (`main.rs`)
Integrate the sidecar lifecycle with the Tauri app:
```rust
use tauri::api::process::{Command, CommandEvent};

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let (mut rx, mut child) = Command::new_sidecar("server")
                .expect("failed to setup sidecar")
                .spawn()
                .expect("failed to spawn sidecar");

            tauri::async_runtime::spawn(async move {
                while let Some(event) = rx.recv().await {
                    if let CommandEvent::Stdout(line) = event {
                        println!("Sidecar: {}", line);
                    }
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

## Advanced Security & CSP
Tauri provides a robust Content Security Policy (CSP) mechanism to prevent XSS and other injection attacks.

- **Strict CSP:**
  ```json
  "security": {
    "csp": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' http://localhost:3847;"
  }
  ```

## Performance Benchmarking (v1 vs v2)
- **Tauri v1:** Uses WebView2 (Windows), WebKit (macOS/Linux).
- **Tauri v2:** Introduces a multi-webview system and refined IPC (inter-process communication) that is up to 2x faster for large data transfers.

### Optimization Strategy: Large Data Handling
When transferring large JSON blobs between frontend and Rust:
1. **Serialization:** Use `serde_json` on the Rust side for efficient parsing.
2. **Binary Transfer:** For images or raw data, use `tauri::WindowEvent` or custom protocols instead of base64 encoding in JSON.

---

> [!TIP]
> Always use `cargo tauri build --runner cargo` if you encounter workspace-related errors during compilation.

> [!CAUTION]
> Avoid putting sensitive keys or logic in the web frontend. Keep them in the Rust backend or a secure sidecar.
