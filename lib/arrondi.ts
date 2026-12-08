// Arrondis des quantites et des couts.

export function round(value: number, decimals = 3) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function arrondi2(valeur: number): number {
  return Math.round(valeur * 100) / 100;
}

export function arrondi3(valeur: number): number {
  return Math.round(valeur * 1000) / 1000;
}
