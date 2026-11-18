export type RobotsRule = { allow: boolean; pattern: string };

/** Lê as regras do grupo `*` e do nosso agente. Regra mais longa vence; empate libera. */
export function parseRobots(text: string): RobotsRule[] {
  const groups: Array<{ agents: string[]; rules: RobotsRule[] }> = [];
  let current: { agents: string[]; rules: RobotsRule[] } | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    if (field === 'allow' || field === 'disallow') {
      lastWasAgent = false;
      if (!current) continue;
      // `Disallow:` vazio libera tudo.
      if (field === 'disallow' && !value) continue;
      if (!value) continue;
      current.rules.push({ allow: field === 'allow', pattern: value });
    }
  }
  const relevant = groups.filter((group) =>
    group.agents.some((agent) => agent === '*' || agent.includes('pulsositereader')),
  );
  return relevant.flatMap((group) => group.rules);
}

function patternMatches(pattern: string, path: string) {
  if (!pattern.includes('*') && !pattern.endsWith('$'))
    return path.startsWith(pattern) || path === pattern;
  const expression = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\\\$$/, '$');
  try {
    return new RegExp('^' + expression).test(path);
  } catch {
    return false;
  }
}

export function robotsAllows(rules: RobotsRule[], path: string) {
  let result = true;
  let length = -1;
  for (const rule of rules) {
    if (!patternMatches(rule.pattern, path)) continue;
    const ruleLength = rule.pattern.replace(/\*/g, '').length;
    if (ruleLength > length || (ruleLength === length && rule.allow)) {
      result = rule.allow;
      length = ruleLength;
    }
  }
  return result;
}
