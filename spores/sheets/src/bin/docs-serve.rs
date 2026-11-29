//! docs-serve: the bounded browser demo for the Docs + Sheets slice.
//!
//! It serves the existing Sheets/IronCalc model over an existing fungOS VFS.
//! Nothing here is a production service: the route is a local demo, and the
//! same page can be put behind the existing frontdoor for a visual check.
use std::{
    net::TcpListener,
    path::PathBuf,
    process::ExitCode,
    sync::{Arc, Mutex},
};

use sheets_spore::{
    docs::DocStore,
    server::{seed_sample, serve},
};

const USAGE: &str = "\
docs-serve — browser document with an embedded IronCalc sheet

  --vfs <dir>       fungOS VFS workspace (default: $FUNGOS_HOME/vfs)
  --cas <dir>       content store for the VFS (default: the machine store)
  --bind <addr>     listen address (default: 127.0.0.1:8804)
  --desktop <id>    required X-Fungos-Desktop scope (optional)
  --sample          seed the engineering revenue sample when empty
";

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("docs-serve: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|arg| arg == "--help" || arg == "-h") {
        print!("{USAGE}");
        return Ok(());
    }
    let bind = option(&args, "--bind").unwrap_or_else(|| "127.0.0.1:8804".into());
    let desktop = option(&args, "--desktop");
    let root = option(&args, "--vfs")
        .map(PathBuf::from)
        .unwrap_or_else(default_vfs_root);
    let cas = option(&args, "--cas").map(PathBuf::from);
    let mut store =
        DocStore::open_with_cas(root.clone(), cas.as_deref()).map_err(|error| error.to_string())?;
    if args.iter().any(|arg| arg == "--sample") {
        seed_sample(&mut store)?;
    }
    let store = Arc::new(Mutex::new(store));
    let listener = TcpListener::bind(&bind).map_err(|error| format!("bind {bind}: {error}"))?;
    println!(
        "docs-serve: listening on http://{} (vfs {}){}",
        listener.local_addr().map_err(|error| error.to_string())?,
        root.display(),
        desktop
            .as_deref()
            .map(|desktop| format!(" desktop {desktop}"))
            .unwrap_or_default()
    );
    serve(listener, store, desktop)
}

fn option(args: &[String], name: &str) -> Option<String> {
    let position = args.iter().position(|arg| arg == name)?;
    args.get(position + 1).cloned()
}

fn default_vfs_root() -> PathBuf {
    if let Some(path) = std::env::var_os("MYCELIUM_VFS_ROOT") {
        return PathBuf::from(path);
    }
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_default();
    home.join(".local/share/fungos/vfs")
}
