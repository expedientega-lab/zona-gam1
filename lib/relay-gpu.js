const { spawnSync } = require('child_process');

function readVideoControllerNames() {
  if (process.platform === 'win32') {
    const result = spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        "(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) -join '|'"
      ],
      { encoding: 'utf8', windowsHide: true }
    );
    return (result.stdout || '')
      .split('|')
      .map((name) => name.trim())
      .filter(Boolean);
  }

  const result = spawnSync('sh', ["-c", "lspci 2>/dev/null | grep -iE 'vga|3d|display' || true"], {
    encoding: 'utf8'
  });
  return (result.stdout || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function detectGpuBackends() {
  const names = readVideoControllerNames();
  let hasNvidia = false;
  let hasAmd = false;
  let hasIntel = false;

  for (const name of names) {
    const lower = name.toLowerCase();
    if (/nvidia|geforce|quadro|rtx|gtx|tesla/.test(lower)) hasNvidia = true;
    else if (/amd|radeon/.test(lower)) hasAmd = true;
    else if (/intel/.test(lower)) hasIntel = true;
  }

  const openclPlatform = hasAmd ? 'AMD' : hasIntel ? 'Intel' : hasNvidia ? 'NVIDIA' : undefined;

  return {
    opencl: hasAmd || hasIntel || hasNvidia,
    cuda: hasNvidia,
    openclPlatform,
    devices: names
  };
}

function resolveGpuBackends(cfg) {
  if (cfg.gpuEnabled === false || cfg.gpuMode === 'off') {
    return { opencl: false, cuda: false, devices: [] };
  }

  const detected = detectGpuBackends();
  const mode = cfg.gpuMode ?? 'auto';

  if (mode === 'opencl') {
    return { ...detected, cuda: false, opencl: detected.opencl || detected.devices.length > 0 };
  }
  if (mode === 'cuda') {
    return { ...detected, opencl: false, cuda: detected.cuda };
  }
  if (mode === 'both') return detected;

  return detected;
}

module.exports = {
  detectGpuBackends,
  resolveGpuBackends
};
