use std::process::Command;

#[tauri::command]
fn start_server() -> Result<(), String> {
    println!("Starting server via Tauri command: node server.js");
    
    // Start the process in a new visible command window (Windows)
    Command::new("cmd")
        .args(&["/C", "start", "node", "server.js"])
        .current_dir("..")
        .spawn()
        .map_err(|e| format!("Failed to spawn terminal for node server.js: {}", e))?;
    
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![start_server])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}

