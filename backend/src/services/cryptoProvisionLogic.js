const CONTAINER_PREFER_SUBSTRINGS = ['nbki', 'bank', 'test', 'client'];

function parseContainerLines(output) {
  const containers = [];
  const lines = String(output || '').split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const fqcnMatch = trimmed.match(/^(\\\\\.\\[^|]+|\/[^\s|]+|[A-Za-z0-9_.-]+)(?:\s*\||\s*$)/);
    if (fqcnMatch) {
      containers.push(fqcnMatch[1].trim());
      continue;
    }

    if (trimmed.startsWith('\\\\.\\') || trimmed.startsWith('/var/opt/cprocsp')) {
      containers.push(trimmed.split(/\s+/)[0]);
    }
  }

  return [...new Set(containers)];
}

function containerMatches(container, pattern) {
  if (!pattern) return true;
  const shortName = container.split('\\').pop();
  const re = new RegExp(pattern, 'i');
  return re.test(container) || re.test(shortName);
}

function pickContainer(containers, options = {}) {
  const { explicit, matchPattern, auto = true } = options;
  const unique = [...new Set(containers.filter(Boolean))];
  if (!unique.length) return null;

  if (explicit) {
    const shortName = explicit.split('\\').pop();
    const found = unique.find(
      (item) => item === explicit || item.endsWith(`\\${shortName}`) || item.endsWith(`/${shortName}`) || item === shortName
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

module.exports = {
  CONTAINER_PREFER_SUBSTRINGS,
  parseContainerLines,
  containerMatches,
  pickContainer,
};
