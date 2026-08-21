/**
 * Colour ramps for thermal and concentration imagery.
 *
 * The thermal ramp is `inferno` — perceptually uniform, monotonic in lightness,
 * and legible in greyscale, which is what a false-colour scale for a *quantity*
 * has to be. Rainbow ramps are avoided deliberately: they invent visual edges at
 * hue boundaries that do not exist in the data, which on a gas overlay reads as a
 * plume boundary that is not there.
 *
 * Gas overlays use a single-hue ramp per species, keyed to that species' own
 * series colour, so the overlay and the trend chart agree without a legend
 * lookup. Colour is never the only channel: every overlay is labelled.
 */

type RGB = [number, number, number]

const INFERNO: RGB[] = [
  [0, 0, 4], [22, 11, 57], [66, 10, 104], [106, 23, 110],
  [147, 38, 103], [188, 55, 84], [221, 81, 58], [243, 120, 25],
  [252, 165, 10], [246, 215, 70], [252, 255, 164],
]

const VIRIDIS: RGB[] = [
  [68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142],
  [38, 130, 142], [31, 158, 137], [53, 183, 121], [109, 205, 89],
  [180, 222, 44], [253, 231, 37],
]

function sample(stops: RGB[], t: number): RGB {
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1)
  const i = Math.floor(x)
  const f = x - i
  const a = stops[i]
  const b = stops[Math.min(i + 1, stops.length - 1)]
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
  ]
}

export const inferno = (t: number) => sample(INFERNO, t)
export const viridis = (t: number) => sample(VIRIDIS, t)

export function hexToRgb(hex: string): RGB {
  const h = hex.replace('#', '')
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ]
}

export function rgbaCss([r, g, b]: RGB, a = 1) {
  return `rgba(${r},${g},${b},${a})`
}

/** CSS gradient string for a legend swatch. */
export function rampCss(fn: (t: number) => RGB, steps = 12) {
  const parts = Array.from({ length: steps }, (_, i) => {
    const t = i / (steps - 1)
    const [r, g, b] = fn(t)
    return `rgb(${r},${g},${b}) ${(t * 100).toFixed(0)}%`
  })
  return `linear-gradient(90deg, ${parts.join(',')})`
}

/**
 * Paint a base64 uint8 buffer into an ImageData using a ramp.
 * `alphaFloor` keeps low values transparent so a gas overlay lets the thermal
 * image beneath it show through instead of covering the scene in a coloured wash.
 */
export function paintGrayscale(
  base64: string,
  width: number,
  height: number,
  ramp: (t: number) => RGB,
  opts: { alphaFloor?: number; gamma?: number } = {},
): ImageData {
  const { alphaFloor = 0, gamma = 1 } = opts
  const bin = atob(base64)
  const out = new Uint8ClampedArray(width * height * 4)
  const n = Math.min(bin.length, width * height)
  for (let i = 0; i < n; i++) {
    const v = bin.charCodeAt(i) / 255
    const t = gamma === 1 ? v : Math.pow(v, gamma)
    const [r, g, b] = ramp(t)
    const o = i * 4
    out[o] = r
    out[o + 1] = g
    out[o + 2] = b
    out[o + 3] = alphaFloor > 0 ? Math.round(255 * Math.min(1, Math.max(0, (t - alphaFloor) / (1 - alphaFloor)))) : 255
  }
  return new ImageData(out, width, height)
}

/** Single-hue ramp from transparent-dark to the gas's own series colour. */
export function gasRamp(hex: string) {
  const [r, g, b] = hexToRgb(hex)
  return (t: number): RGB => {
    // Lift toward white at the very top so a saturated core still reads as
    // "more" rather than saturating flat.
    const boost = Math.max(0, (t - 0.82) / 0.18)
    return [
      Math.round(r * (0.25 + 0.75 * t) + (255 - r) * boost * 0.55),
      Math.round(g * (0.25 + 0.75 * t) + (255 - g) * boost * 0.55),
      Math.round(b * (0.25 + 0.75 * t) + (255 - b) * boost * 0.55),
    ]
  }
}
