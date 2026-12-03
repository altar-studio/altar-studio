//! What this computer can run, so the speech model keeps up with the speaker.
//!
//! The models run on the processor (sherpa-onnx's CPU build; a graphics card is not used), so the
//! check is the chip and the memory. Apple Silicon Macs run the Accurate model (Parakeet, 460 MB)
//! comfortably. Intel Macs, and PCs with fewer than 8 logical processors or less than 16 GB of
//! memory, would fall behind with it: transcripts arrive late and partial results thin out, which
//! makes Autopilot late. There, the automatic choice is the Standard model, with a warning.
//!
//! This is a rule of thumb. Autopilot's recordings measure how fast each model really runs here
//! (Phase 3).

use std::path::Path;
use std::sync::OnceLock;

use serde::Serialize;

/// The 460 MB model that needs a fast computer.
pub const ACCURATE_MODEL: &str = "parakeet-tdt-0.6b-v2-en";
/// The model for every other computer.
pub const STANDARD_MODEL: &str = "moonshine-base-en";
const LIGHT_MODEL: &str = "moonshine-tiny-en";

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Machine {
    /// The processor's name ("Apple M2 Pro"), when known.
    pub chip: Option<String>,
    pub apple_silicon: bool,
    /// Logical processors.
    pub cores: usize,
    /// Memory in GB, when known.
    pub memory_gb: Option<u32>,
    /// Whether the Accurate model keeps up here.
    pub runs_accurate: bool,
    /// "Apple M2 Pro · 32 GB", for messages.
    pub summary: String,
}

/// This computer (looked up once).
pub fn machine() -> &'static Machine {
    static MACHINE: OnceLock<Machine> = OnceLock::new();
    MACHINE.get_or_init(|| {
        let cores = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
        let (chip, apple_silicon, memory) = platform();
        let memory_gb = memory.map(|bytes| (bytes as f64 / 1_073_741_824.0).round() as u32);
        describe(chip, apple_silicon, cores, memory_gb, cfg!(target_os = "macos"))
    })
}

fn describe(chip: Option<String>, apple_silicon: bool, cores: usize, memory_gb: Option<u32>, mac: bool) -> Machine {
    let runs_accurate = if mac { apple_silicon } else { cores >= 8 && memory_gb.is_some_and(|gb| gb >= 16) };
    let what = chip.clone().unwrap_or_else(|| format!("{cores} processors"));
    let summary = match memory_gb {
        Some(gb) => format!("{what} · {gb} GB"),
        None => what,
    };
    Machine { chip, apple_silicon, cores, memory_gb, runs_accurate, summary }
}

/// The model to use when the choice is left to Autopilot, and what to tell the operator about it.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelAdvice {
    pub model: String,
    /// The computer is too slow for the Accurate model, so a smaller one is used.
    pub warning: Option<String>,
    /// The computer could run the Accurate model, but it is not downloaded.
    pub hint: Option<String>,
}

/// Automatic choice: the Accurate model where it keeps up (once downloaded), otherwise Standard.
pub fn automatic_model(models_dir: &Path) -> ModelAdvice {
    advise(machine(), &|id| crate::model_installed(models_dir, id))
}

fn advise(m: &Machine, installed: &dyn Fn(&str) -> bool) -> ModelAdvice {
    // Without Standard, a computer that has only the Light model uses it rather than nothing.
    let fallback = if !installed(STANDARD_MODEL) && installed(LIGHT_MODEL) { LIGHT_MODEL } else { STANDARD_MODEL };
    if m.runs_accurate {
        if installed(ACCURATE_MODEL) {
            return ModelAdvice { model: ACCURATE_MODEL.into(), warning: None, hint: None };
        }
        return ModelAdvice {
            model: fallback.into(),
            warning: None,
            hint: Some(format!("This computer ({}) can run the Accurate model. Download it (460 MB) for better results.", m.summary)),
        };
    }
    ModelAdvice {
        model: fallback.into(),
        warning: Some(format!("This computer ({}) would fall behind with the Accurate model, so Autopilot uses {}.", m.summary, crate::model_name(fallback).unwrap_or("a smaller model"))),
        hint: None,
    }
}

/// A warning for choosing `model` on this computer: the Accurate model where it would lag.
pub fn model_warning(model: &str) -> Option<String> {
    let m = machine();
    (model == ACCURATE_MODEL && !m.runs_accurate).then(|| format!("The Accurate model may fall behind on this computer ({}). Standard is recommended.", m.summary))
}

/* ---------------- Per platform: (chip, Apple Silicon, memory in bytes) ---------------- */

#[cfg(target_os = "macos")]
fn platform() -> (Option<String>, bool, Option<u64>) {
    let sysctl = |key: &str| {
        std::process::Command::new("/usr/sbin/sysctl")
            .args(["-n", key])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .filter(|s| !s.is_empty())
    };
    // hw.optional.arm64 is 1 on Apple Silicon, also for an Intel build running under Rosetta.
    let apple_silicon = cfg!(target_arch = "aarch64") || sysctl("hw.optional.arm64").as_deref() == Some("1");
    (sysctl("machdep.cpu.brand_string"), apple_silicon, sysctl("hw.memsize").and_then(|s| s.parse().ok()))
}

#[cfg(target_os = "linux")]
fn platform() -> (Option<String>, bool, Option<u64>) {
    let field = |file: &str, key: &str| {
        std::fs::read_to_string(file).ok().and_then(|t| t.lines().find(|l| l.starts_with(key)).and_then(|l| l.split_once(':')).map(|(_, v)| v.trim().to_string()))
    };
    let memory = field("/proc/meminfo", "MemTotal").and_then(|v| v.trim_end_matches("kB").trim().parse::<u64>().ok()).map(|kb| kb * 1024);
    (field("/proc/cpuinfo", "model name"), false, memory)
}

#[cfg(windows)]
fn platform() -> (Option<String>, bool, Option<u64>) {
    #[repr(C)]
    struct MemoryStatusEx {
        length: u32,
        memory_load: u32,
        total_phys: u64,
        avail_phys: u64,
        total_page_file: u64,
        avail_page_file: u64,
        total_virtual: u64,
        avail_virtual: u64,
        avail_extended_virtual: u64,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalMemoryStatusEx(buffer: *mut MemoryStatusEx) -> i32;
    }
    let mut s = MemoryStatusEx {
        length: std::mem::size_of::<MemoryStatusEx>() as u32,
        memory_load: 0,
        total_phys: 0,
        avail_phys: 0,
        total_page_file: 0,
        avail_page_file: 0,
        total_virtual: 0,
        avail_virtual: 0,
        avail_extended_virtual: 0,
    };
    // SAFETY: the buffer is a MEMORYSTATUSEX with its length set, as the function requires.
    let ok = unsafe { GlobalMemoryStatusEx(&mut s) } != 0;
    (None, false, ok.then_some(s.total_phys))
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
fn platform() -> (Option<String>, bool, Option<u64>) {
    (None, false, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apple_silicon_runs_the_accurate_model_and_intel_macs_do_not() {
        assert!(describe(Some("Apple M1".into()), true, 8, Some(8), true).runs_accurate);
        let intel = describe(Some("Intel(R) Core(TM) i7-8850H".into()), false, 12, Some(32), true);
        assert!(!intel.runs_accurate);
        assert_eq!(intel.summary, "Intel(R) Core(TM) i7-8850H · 32 GB");
    }

    #[test]
    fn pcs_need_eight_processors_and_sixteen_gb() {
        assert!(describe(None, false, 12, Some(16), false).runs_accurate);
        assert!(!describe(None, false, 4, Some(16), false).runs_accurate);
        assert!(!describe(None, false, 16, Some(8), false).runs_accurate);
        assert!(!describe(None, false, 16, None, false).runs_accurate);
        assert_eq!(describe(None, false, 4, None, false).summary, "4 processors");
    }

    #[test]
    fn the_automatic_choice_follows_the_computer() {
        let fast = describe(Some("Apple M2 Pro".into()), true, 10, Some(32), true);
        let slow = describe(None, false, 4, Some(8), false);
        let all = |_: &str| true;
        let standard_only = |id: &str| id == STANDARD_MODEL;
        let light_only = |id: &str| id == LIGHT_MODEL;

        assert_eq!(advise(&fast, &all), ModelAdvice { model: ACCURATE_MODEL.into(), warning: None, hint: None });
        let a = advise(&fast, &standard_only);
        assert_eq!(a.model, STANDARD_MODEL);
        assert!(a.hint.unwrap().contains("Download it"));

        let a = advise(&slow, &all);
        assert_eq!(a.model, STANDARD_MODEL);
        assert!(a.warning.unwrap().contains("would fall behind"));
        assert_eq!(advise(&slow, &light_only).model, LIGHT_MODEL);
    }

    #[test]
    fn this_computer_is_described() {
        let m = machine();
        println!("{m:?}");
        assert!(m.cores >= 1);
        assert!(!m.summary.is_empty());
    }
}
