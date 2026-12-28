const palette = ['#b2d8fa', '#f4c643', '#f36b76', '#f1f0eb', '#c4a4ef', '#e87939', '#e597bf', '#33396e'];

function hash(name) {
  let value = 0;
  for (const char of name) value = (Math.imul(value, 31) + char.codePointAt(0)) >>> 0;
  return value;
}

function colors(value) {
  return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
}

export function contrast(a, b) {
  const light = (hex) => colors(hex).reduce((sum, channel, i) => sum + channel * [0.2126, 0.7152, 0.0722][i], 0);
  return (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
}

export function teamIdentity(team) {
  const value = hash(team.name);
  return {
    name: team.name,
    initials: team.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase(),
    badge: value % 6,
    badgeColor: palette[value % palette.length],
    shirt: palette[value % palette.length],
    keeper: '#f88a33',
  };
}

export function matchIdentity(teams) {
  const [first, second] = teams.map(teamIdentity);
  if (contrast(first.shirt, second.shirt) < 3) {
    second.shirt = contrast(first.shirt, '#20224a') >= 3 ? '#20224a' : '#f1f0eb';
  }
  // Keep the keeper distinct from both outfield sides in shape decoration and color.
  const keepers = ['#75f5ce', '#ff884d', '#fb72ec'];
  first.keeper = keepers.find((color) => color !== first.shirt && color !== second.shirt);
  second.keeper = keepers.find((color) => color !== first.keeper && color !== first.shirt && color !== second.shirt);
  return [first, second];
}
