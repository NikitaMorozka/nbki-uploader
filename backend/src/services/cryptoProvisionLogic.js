const CONTAINER_PREFER_SUBSTRINGS = ['nbki', 'bank', 'test', 'client'];

/** Строки csptest, которые не являются именами контейнеров */
const CONTAINER_NOISE = new Set([
  'ok', 'error', 'failed', 'success', 'acquirecontext', 'verifycontext',
  'enum_cont', 'total', 'containers', 'cont',
]);

function isValidContainerName(name) {
  if (!name || name.length < 3) return false;
  if (CONTAINER_NOISE.has(name.toLowerCase())) return false;
  if (name.startsWith('\\\\.\\')) return true;
  if (name.startsWith('/var/opt/cprocsp')) return true;
  return false;
}

function parseContainerLines(output) {
  const containers = [];
  const lines = String(output || '').split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Полное имя: \\.\HDIMAGE\testbank2025
    const winMatch = trimmed.match(/^(\\\\\.\\[^\s|,;]+)/);
    if (winMatch) {
      containers.push(winMatch[1]);
      continue;
    }

    // Linux-путь: /var/opt/cprocsp/keys/...
    const linuxMatch = trimmed.match(/^(\/var\/opt\/cprocsp\/[^\s|,;]+)/);
    if (linuxMatch) {
      containers.push(linuxMatch[1]);
    }
  }

  return [...new Set(containers.filter(isValidContainerName))];
}

function containerShortName(container) {
  if (!container) return '';
  const parts = container.split(/[/\\]/);
  return parts[parts.length - 1] || container;
}

function containerMatches(container, pattern) {
  if (!pattern) return true;
  const shortName = containerShortName(container);
  const re = new RegExp(pattern, 'i');
  return re.test(container) || re.test(shortName);
}

function pickContainer(containers, options = {}) {
  const valid = containers.filter(isValidContainerName);
  const { explicit, matchPattern, auto = true } = options;
  const unique = [...new Set(valid.filter(Boolean))];
  if (!unique.length) return null;

  if (explicit) {
    const shortName = containerShortName(explicit);
    const found = unique.find(
      (item) =>
        item === explicit ||
        containerShortName(item) === shortName ||
        item.endsWith(`\\${shortName}`) ||
        item.endsWith(`/${shortName}`)
    );
    if (found) return found;
    if (!auto) return null;
  }

  if (matchPattern) {
    const matched = unique.filter((item) => containerMatches(item, matchPattern));
    if (matched.length === 1) return matched[0];
    if (matched.length > 1) {
      for (const hint of CONTAINER_PREFER_SUBSTRINGS) {
        const preferred = matched.find((item) => item.toLowerCase().includes(hint));
        if (preferred) return preferred;
      }
      return matched[0];
    }
  }

  if (unique.length === 1) return unique[0];

  for (const hint of CONTAINER_PREFER_SUBSTRINGS) {
    const preferred = unique.find((item) => item.toLowerCase().includes(hint));
    if (preferred) return preferred;
  }

  return null;
}

/** Варианты --cert для CryptoPro curl (короткое имя обычно надёжнее на Linux) */
function buildContainerCertArgs(container) {
  const short = containerShortName(container);
  const full = container.startsWith('cont:') ? container.slice(5) : container;
  const candidates = [];

  if (short && short !== full) {
    candidates.push(`cont:${short}`);
  }
  if (full) {
    candidates.push(full.startsWith('cont:') ? full : `cont:${full}`);
  }

  return [...new Set(candidates)];
}

module.exports = {
  CONTAINER_PREFER_SUBSTRINGS,
  CONTAINER_NOISE,
  isValidContainerName,
  parseContainerLines,
  containerShortName,
  containerMatches,
  pickContainer,
  buildContainerCertArgs,
};
