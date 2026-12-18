//! What each terminal's processes use of this machine, asked of the process
//! table. Only processes on this machine count: a WSL or SSH terminal is a
//! `wsl.exe` or `ssh` here, so its figures are that relay alone.

use crate::pty;
use serde::Serialize;
use std::collections::HashMap;
#[cfg(any(target_os = "linux", windows, test))]
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Runtime};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub id: String,
    pub cwd: String,
    /// The share of the whole machine's CPU, in percent. `None` until a second
    /// reading gives a rate to compare with.
    pub cpu: Option<f64>,
    /// Resident memory of the terminal's processes, in bytes.
    pub memory: u64,
}

type Counters = (Duration, u64);
type Totals = HashMap<u32, Counters>;

/// A terminal's CPU time at the moment it was read.
#[derive(Clone, Copy)]
struct Reading {
    at: Instant,
    cpu: Duration,
}

#[derive(Default)]
pub struct UsageState {
    last: Mutex<HashMap<String, Reading>>,
}

/// Every terminal's usage as it stands, polled while the sidebar shows it.
#[tauri::command(async)]
pub fn terminal_usage<R: Runtime>(app: AppHandle<R>) -> Vec<Usage> {
    let sessions = pty::running(&app);
    let roots: Vec<_> = sessions.iter().filter_map(|session| session.pid).collect();
    let totals = if roots.is_empty() {
        Totals::new()
    } else {
        table(&roots)
    };
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
    let now = Instant::now();
    let state = app.state::<UsageState>();
    let mut last = crate::sync::lock(&state.last);
    let mut next = HashMap::new();
    let usage = sessions
        .into_iter()
        .filter_map(|session| {
            let pid = session.pid?;
            let (cpu, memory) = totals.get(&pid).copied().unwrap_or_default();
            let reading = Reading { at: now, cpu };
            let share = last
                .get(&session.id)
                .map(|before| share(*before, reading, cores));
            next.insert(session.id.clone(), reading);
            Some(Usage {
                id: session.id,
                cwd: session.cwd,
                cpu: share,
                memory,
            })
        })
        .collect();
    // Replaced whole, so a terminal that has gone takes its reading with it.
    *last = next;
    usage
}

/// Index the snapshot once. Only terminal processes need the more expensive
/// memory and timing reads, even when their parents appear later in the snapshot.
#[cfg(any(target_os = "linux", windows, test))]
fn totals(
    roots: &[u32],
    pairs: impl IntoIterator<Item = (u32, u32)>,
    mut read: impl FnMut(u32) -> Option<Counters>,
) -> Totals {
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for (pid, parent) in pairs {
        children.entry(parent).or_default().push(pid);
    }
    let mut samples = HashMap::new();
    let mut result = Totals::new();
    for &root in roots {
        let mut stack = vec![root];
        let mut seen = HashSet::new();
        let mut total = (Duration::ZERO, 0);
        while let Some(pid) = stack.pop() {
            // PID reuse can produce cycles in a snapshot.
            if !seen.insert(pid) {
                continue;
            }
            if let Some((cpu, memory)) = *samples.entry(pid).or_insert_with(|| read(pid)) {
                total.0 += cpu;
                total.1 += memory;
            } else if pid != root {
                // Preserve the old table's boundary at an inaccessible intermediate process.
                continue;
            }
            if let Some(ids) = children.get(&pid) {
                stack.extend(ids);
            }
        }
        result.insert(root, total);
    }
    result
}

/// The percent of the whole machine's CPU used between two readings.
fn share(before: Reading, now: Reading, cores: usize) -> f64 {
    let wall = now.at.duration_since(before.at).as_secs_f64();
    if wall <= 0.0 {
        return 0.0;
    }
    let used = now.cpu.saturating_sub(before.cpu).as_secs_f64();
    used / wall / cores as f64 * 100.0
}

/// Read parent IDs and CPU time together. Only open a status file for a terminal or child.
#[cfg(target_os = "linux")]
fn table(roots: &[u32]) -> Totals {
    let Ok(entries) = std::fs::read_dir("/proc") else {
        return Totals::new();
    };
    let processes: HashMap<_, _> = entries
        .flatten()
        .filter_map(|entry| {
            let pid: u32 = entry.file_name().to_str()?.parse().ok()?;
            let stat = std::fs::read_to_string(entry.path().join("stat")).ok()?;
            // The command name sits in parentheses and may hold spaces, so the
            // fields are counted from its end.
            let (_, rest) = stat.rsplit_once(") ")?;
            let mut fields = rest.split_whitespace();
            // From the state field on: parent is 1, utime 11 and stime 12.
            let parent: u32 = fields.nth(1)?.parse().ok()?;
            let ticks = fields.nth(9)?.parse::<u64>().ok()? + fields.next()?.parse::<u64>().ok()?;
            // Linux builds supported here use 100 ticks per second.
            Some((pid, (parent, Duration::from_millis(ticks * 10))))
        })
        .collect();
    let pairs = processes.iter().map(|(&pid, &(parent, _))| (pid, parent));
    totals(roots, pairs, |pid| {
        let (_, cpu) = *processes.get(&pid)?;
        let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
        let kib: u64 = status
            .lines()
            .find_map(|line| line.strip_prefix("VmRSS:"))?
            .split_whitespace()
            .next()?
            .parse()
            .ok()?;
        Some((cpu, kib * 1024))
    })
}

/// The snapshot gives all parents without opening a handle to every process.
#[cfg(windows)]
fn table(roots: &[u32]) -> Totals {
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::ProcessStatus::{
        GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
    };
    use windows_sys::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_VM_READ,
    };
    let mut pairs = Vec::new();
    // SAFETY: the snapshot handle is closed once walked, and the entry is sized
    // as the walk requires.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return Totals::new();
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snapshot, &mut entry) != 0;
        while more {
            pairs.push((entry.th32ProcessID, entry.th32ParentProcessID));
            more = Process32NextW(snapshot, &mut entry) != 0;
        }
        CloseHandle(snapshot);
    }
    totals(roots, pairs, |pid| {
        // SAFETY: the handle is closed before the reading leaves this closure, and
        // the counters are sized as the call requires.
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, pid);
            if process.is_null() {
                return None;
            }
            let (mut created, mut exited, mut kernel, mut user) = (
                std::mem::zeroed::<FILETIME>(),
                std::mem::zeroed::<FILETIME>(),
                std::mem::zeroed::<FILETIME>(),
                std::mem::zeroed::<FILETIME>(),
            );
            let mut counters: PROCESS_MEMORY_COUNTERS = std::mem::zeroed();
            counters.cb = size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
            let timed = GetProcessTimes(process, &mut created, &mut exited, &mut kernel, &mut user);
            let sized = GetProcessMemoryInfo(process, &mut counters, counters.cb);
            CloseHandle(process);
            if timed == 0 {
                return None;
            }
            let hundreds_of_ns = |time: FILETIME| {
                (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime)
            };
            let cpu = Duration::from_nanos(
                hundreds_of_ns(kernel).saturating_add(hundreds_of_ns(user)) * 100,
            );
            let memory = if sized == 0 {
                0
            } else {
                counters.WorkingSetSize as u64
            };
            Some((cpu, memory))
        }
    })
}

#[cfg(not(any(target_os = "linux", windows)))]
fn table(_roots: &[u32]) -> Totals {
    Totals::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_samples_terminal_trees_even_when_children_come_first() {
        let pairs = [(12, 11), (11, 10), (10, 1), (20, 1), (21, 20)];
        let mut sampled = Vec::new();
        let result = totals(&[10, 11], pairs, |pid| {
            sampled.push(pid);
            Some(match pid {
                10 => (Duration::from_millis(500), 100),
                11 => (Duration::from_millis(200), 20),
                12 => (Duration::from_millis(300), 3),
                _ => panic!("unrelated process"),
            })
        });
        assert_eq!(sampled, [10, 11, 12]);
        assert_eq!(result[&10], (Duration::from_millis(1000), 123));
        assert_eq!(result[&11], (Duration::from_millis(500), 23));
    }

    #[test]
    fn missing_processes_and_cycles_do_not_double_count() {
        let pairs = [(11, 10), (12, 11), (13, 12), (14, 13), (11, 12)];
        let result = totals(&[10, 13, 20], pairs, |pid| {
            matches!(pid, 11 | 12 | 14).then_some((Duration::from_secs(1), 1))
        });
        assert_eq!(result[&10], (Duration::from_secs(2), 2));
        assert_eq!(result[&13], (Duration::from_secs(1), 1));
        assert_eq!(result[&20], Counters::default());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn reads_this_process_off_the_table() {
        let me = std::process::id();
        let (_, memory) = table(&[me])[&me];
        assert!(memory > 0);
    }

    #[test]
    fn shares_the_cpu_time_of_the_whole_machine() {
        let at = Instant::now();
        let before = Reading {
            at,
            cpu: Duration::from_secs(1),
        };
        let now = Reading {
            at: at + Duration::from_secs(2),
            cpu: Duration::from_secs(2),
        };
        // One second of CPU over two seconds on four cores is an eighth of the machine.
        assert_eq!(share(before, now, 4), 12.5);
        // A total that drops, as when a process exits, reads as no CPU rather than a negative one.
        let shrunk = Reading {
            at: now.at + Duration::from_secs(1),
            cpu: Duration::from_secs(1),
        };
        assert_eq!(share(now, shrunk, 4), 0.0);
    }
}
