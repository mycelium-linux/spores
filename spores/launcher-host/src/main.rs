//! Wasmtime host for the installed Spore launcher.
#![allow(clippy::items_after_test_module)]

use std::io::Write;
use std::process::{Command, Stdio};

use anyhow::{Context, Result, anyhow, bail};
use spore_catalog::{LaunchTarget, Launcher, SporeCatalog, SporeEntry, SurfaceKind};
use wasmtime::component::HasSelf;
use wasmtime::{Engine, Store};
use wasmtime_wasi::{ResourceTable, WasiCtx, WasiCtxBuilder, WasiCtxView, WasiView};

wasmtime::component::bindgen!({ path: "wit", world: "launcher-spore" });

struct State {
    catalog: SporeCatalog,
    launcher: SystemLauncher,
    wasi: WasiCtx,
    table: ResourceTable,
}

impl WasiView for State {
    fn ctx(&mut self) -> WasiCtxView<'_> {
        WasiCtxView {
            ctx: &mut self.wasi,
            table: &mut self.table,
        }
    }
}

impl soil::spore::catalog::Host for State {
    fn entries(&mut self) -> Result<Vec<soil::spore::catalog::Entry>, soil::spore::catalog::Error> {
        Ok(self
            .catalog
            .entries()
            .iter()
            .map(|entry| soil::spore::catalog::Entry {
                id: entry.id.clone(),
                name: entry.name.clone(),
                // The catalog carries no separate display title yet; the
                // registry name is what a launcher row shows.
                title: entry.name.clone(),
                version: entry.version.clone(),
                summary: entry.summary.clone(),
                workspace: entry.workspace.clone(),
                default_surface: entry.manifest.launch.default.clone(),
                // The package's own mark, if it ships one: the source a
                // launcher rasterises into its tile.
                mark: entry.mark.clone(),
                // A declared surface is a record now: the name and artifact are
                // what the launcher opens, the kind is what it must be able to
                // present.
                surfaces: entry
                    .surfaces()
                    .into_iter()
                    .map(|surface| soil::spore::catalog::Surface {
                        name: surface.name,
                        kind: match surface.kind {
                            SurfaceKind::Canvas => soil::spore::catalog::SurfaceKind::Canvas,
                            SurfaceKind::Web => soil::spore::catalog::SurfaceKind::Web,
                        },
                        entry: surface.entry,
                        requires: surface.requires,
                    })
                    .collect(),
            })
            .collect())
    }

    fn launch(
        &mut self,
        id: String,
        surface: String,
    ) -> Result<soil::spore::catalog::Launched, soil::spore::catalog::Failure> {
        let entry =
            self.catalog
                .get(&id)
                .cloned()
                .ok_or_else(|| soil::spore::catalog::Failure {
                    code: soil::spore::catalog::Error::NotFound,
                    detail: format!("no Spore named {id}"),
                })?;
        // Which surfaces exist, and whether this host can present one, is the
        // manifest's answer -- not a second one written here.
        let target = entry
            .resolve(&surface, &SystemLauncher::KINDS)
            .map_err(|error| soil::spore::catalog::Failure {
                code: match error.code() {
                    "not-found" => soil::spore::catalog::Error::NotFound,
                    _ => soil::spore::catalog::Error::Unsupported,
                },
                detail: error.to_string(),
            })?;
        let opened = self.launcher.launch(&entry, &target).map_err(|detail| {
            soil::spore::catalog::Failure {
                code: soil::spore::catalog::Error::Io,
                detail,
            }
        })?;
        Ok(soil::spore::catalog::Launched {
            id,
            surface,
            target: opened,
        })
    }

    /// This host has no store: it launches Spores that are already on disk, so
    /// installing is refused rather than pretended. The WIT says a host without
    /// a store answers `denied`, and that is what a window can show.
    fn install(
        &mut self,
        id: String,
    ) -> Result<soil::spore::catalog::Installed, soil::spore::catalog::Failure> {
        Err(soil::spore::catalog::Failure {
            code: soil::spore::catalog::Error::Denied,
            detail: format!("this host has no store, so it cannot install {id}"),
        })
    }

    fn running(&mut self) -> Vec<String> {
        // This host hands the launch to canvasctl or the browser and owns no
        // child to reap, so it has nothing it can honestly call running.
        Vec::new()
    }

    fn stop(&mut self, id: String) -> Result<(), soil::spore::catalog::Failure> {
        Err(soil::spore::catalog::Failure {
            code: soil::spore::catalog::Error::NotFound,
            detail: format!("{id} was not started by this host"),
        })
    }
}

struct SystemLauncher;

impl SystemLauncher {
    /// The kinds this host can present. A host without a browser view would
    /// leave `Web` out here and refuse those surfaces before opening anything.
    const KINDS: [SurfaceKind; 2] = [SurfaceKind::Canvas, SurfaceKind::Web];
}

impl Launcher for SystemLauncher {
    fn launch(&mut self, entry: &SporeEntry, target: &LaunchTarget<'_>) -> Result<String, String> {
        match target.kind {
            // `native` resolves to no kind on purpose: the package brings its own
            // artifacts, so there is no host capability to be missing. What it
            // needs is the runner, which is what a person types by hand --
            // `soil spore run <package> --surface window`. The launcher only had
            // arms for a Canvas workspace and a browser, so every Spore drawn by
            // itself (the Skykeep apps among them) was refused here.
            None => {
                let soil = std::env::var("SOIL").unwrap_or_else(|_| "soil".into());
                let mut command = Command::new(&soil);
                command
                    .arg("spore")
                    .arg("run")
                    .arg(&entry.root)
                    .arg("--surface")
                    .arg("window")
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    // A window that fails to open should say why somewhere a
                    // person can read, not vanish into a null.
                    .stderr(Stdio::inherit());
                // A photo view draws nothing without a workspace to read; the
                // desktop keeps one at the same place soil defaults to.
                let vfs = data_dir("vfs");
                if vfs.is_dir() {
                    command.arg("--vfs-root").arg(&vfs);
                }
                let child = command
                    .spawn()
                    .map_err(|error| format!("start {soil}: {error}"))?;
                Ok(format!("native:{} pid={}", entry.name, child.id()))
            }
            Some(SurfaceKind::Canvas) => {
                let workspace = entry
                    .workspace
                    .as_deref()
                    .ok_or_else(|| "Spore has no Canvas workspace".to_string())?;
                let mut child =
                    Command::new(std::env::var("CANVASCTL").unwrap_or_else(|_| "canvasctl".into()))
                        .stdin(Stdio::piped())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .spawn()
                        .map_err(|error| format!("start canvasctl: {error}"))?;
                child
                    .stdin
                    .as_mut()
                    .ok_or_else(|| "canvasctl stdin unavailable".to_string())?
                    .write_all(format!("workspace switch {workspace}\n").as_bytes())
                    .map_err(|error| format!("write canvasctl: {error}"))?;
                let status = child
                    .wait()
                    .map_err(|error| format!("wait canvasctl: {error}"))?;
                if !status.success() {
                    return Err(format!("canvasctl exited {status}"));
                }
                Ok(format!("workspace:{workspace}"))
            }
            Some(SurfaceKind::Web) => {
                let surface_id = entry
                    .workspace
                    .as_deref()
                    .unwrap_or(&entry.name)
                    .trim_end_matches("-dev");
                let url = format!("http://127.0.0.1:8088/?surface={surface_id}");
                open_window(&url, &entry.name, &entry.id)?;
                Ok(url)
            }
        }
    }
}

/// Where this machine keeps a store the runner reads: the same
/// `~/.local/share/fungos` every soil default names.
fn data_dir(name: &str) -> std::path::PathBuf {
    std::path::PathBuf::from(std::env::var_os("HOME").unwrap_or_default())
        .join(".local/share/fungos")
        .join(name)
}

/// Ask the local Loam supervisor for a native window. The launcher does not
/// own the window or the child process; closing the window is a surface event,
/// not a launcher failure.
fn open_window(url: &str, title: &str, id: &str) -> Result<(), String> {
    let loamd = std::env::var("LOAMD").unwrap_or_else(|_| "loamd".into());
    open_window_with(&loamd, url, title, id)
}

fn open_window_with(loamd: &str, url: &str, title: &str, id: &str) -> Result<(), String> {
    let status = Command::new(loamd)
        .arg("window")
        .arg("start")
        .arg(url)
        .arg("--id")
        .arg(format!("{id}-web"))
        .arg("--title")
        .arg(title)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::inherit())
        .status()
        .map_err(|error| format!("start {loamd} window: {error}"))?;
    status
        .success()
        .then_some(())
        .ok_or_else(|| format!("{loamd} window start exited {status}"))
}

#[cfg(test)]
#[allow(clippy::items_after_test_module)]
mod tests {
    use super::*;

    #[test]
    fn web_launch_asks_loamd_for_a_window() {
        let dir = std::env::temp_dir().join(format!("launcher-window-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("loamd");
        let args = dir.join("args");
        std::fs::write(
            &script,
            format!("#!/bin/sh\nprintf '%s\\n' \"$@\" > {}\n", args.display()),
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        open_window_with(
            script.to_str().unwrap(),
            "http://127.0.0.1:8088/?surface=app",
            "app",
            "dev.fungos.app",
        )
        .unwrap();
        let args = std::fs::read_to_string(&args).unwrap();
        assert_eq!(
            args,
            "window\nstart\nhttp://127.0.0.1:8088/?surface=app\n--id\ndev.fungos.app-web\n--title\napp\n"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}

fn main() -> Result<()> {
    let mut args = std::env::args().skip(1).peekable();
    let mut root = std::env::var("SPORE_ROOT").unwrap_or_else(|_| "spores".into());
    if args.peek().map(String::as_str) == Some("--root") {
        args.next();
        root = args.next().ok_or_else(|| anyhow!("--root needs a path"))?;
    }
    let command = args.next().unwrap_or_else(|| "list".into());
    let module =
        std::env::var("LAUNCHER_SPORE").unwrap_or_else(|_| "spores/launcher/module.wasm".into());

    let catalog = SporeCatalog::scan(&root).context("scan Spore catalog")?;
    let engine = Engine::default();
    let component = wasmtime::component::Component::from_file(&engine, &module)
        .map_err(anyhow::Error::from)
        .with_context(|| format!("load component {module}"))?;
    let mut linker = wasmtime::component::Linker::<State>::new(&engine);
    wasmtime_wasi::p2::add_to_linker_sync::<State>(&mut linker)
        .map_err(anyhow::Error::from)
        .context("link wasi")?;
    soil::spore::catalog::add_to_linker::<State, HasSelf<State>>(&mut linker, |state| state)
        .map_err(anyhow::Error::from)
        .context("link soil:spore")?;
    let mut store = Store::new(
        &engine,
        State {
            catalog,
            launcher: SystemLauncher,
            wasi: WasiCtxBuilder::new().inherit_stdio().build(),
            table: ResourceTable::new(),
        },
    );
    let bindings = LauncherSpore::instantiate(&mut store, &component, &linker)
        .map_err(anyhow::Error::from)
        .context("instantiate launcher Spore")?;
    match command.as_str() {
        "list" => {
            let json = bindings
                .call_snapshot(&mut store)
                .map_err(anyhow::Error::from)?
                .map_err(|error| anyhow!("snapshot: {error}"))?;
            println!("{}", String::from_utf8_lossy(&json));
        }
        "launch" => {
            let id = args.next().ok_or_else(|| anyhow!("launch needs an id"))?;
            let surface = args
                .next()
                .ok_or_else(|| anyhow!("launch needs a surface"))?;
            let target = bindings
                .call_launch(&mut store, &id, &surface)
                .map_err(anyhow::Error::from)?
                .map_err(|error| anyhow!("launch: {error}"))?;
            println!("{target}");
        }
        other => bail!("unknown command {other}; use list or launch"),
    }
    Ok(())
}
