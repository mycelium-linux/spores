//! `mycelium-yet`: read canonical claim facts and emit a Soil snapshot.
//!
//!   mycelium-yet --input examples/input.json [--json]
//!
//! Reading a file is a host authority. The Lua view receives only the projected
//! snapshot and never gets the path or the raw records.

use std::io::{Read, Write};
use std::process::ExitCode;

use mycelium_yet::{Input, project, to_lua};

const USAGE: &str = "\
mycelium-yet — Are We Mycelium Yet? projection

usage:
  mycelium-yet --input FILE [--json]
  mycelium-yet --json < FILE

The default output is the Lua snapshot `spore-serve` loads. `--json` is the
inspectable projection for tests, CI and the internal API.
";

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("mycelium-yet: {error}");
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
    let json = args.iter().any(|arg| arg == "--json");
    let input = match args.iter().position(|arg| arg == "--input") {
        Some(index) => {
            let path = args.get(index + 1).ok_or("--input needs a path")?;
            std::fs::read_to_string(path).map_err(|error| format!("read {path}: {error}"))?
        }
        None => {
            let mut input = String::new();
            std::io::stdin()
                .read_to_string(&mut input)
                .map_err(|error| format!("read stdin: {error}"))?;
            input
        }
    };
    let input: Input =
        serde_json::from_str(&input).map_err(|error| format!("input JSON: {error}"))?;
    let snapshot = project(&input);
    let body = if json {
        serde_json::to_string_pretty(&snapshot).map_err(|error| error.to_string())?
    } else {
        to_lua(&snapshot).map_err(|error| error.to_string())?
    };
    std::io::stdout()
        .write_all(body.as_bytes())
        .map_err(|error| format!("write stdout: {error}"))?;
    Ok(())
}
