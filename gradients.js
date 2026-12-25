export const GRADIENTS = {
    sunset: {
        label: "Sunset",
        stops: [
            "#fde6b0",
            "#feda93",
            "#fdd18e",
            "#fba56a",
            "#f47a57",
            "#e9594f",
            "#c13944",
            "#85273d"
        ]
    },
    ocean: {
        label: "Ocean",
        stops: [
            "#cbe8f6",
            "#8ac6e0",
            "#4e9ab8",
            "#2a6f97",
            "#1b4965",
            "#0f2d47"
        ]
    },
    aurora: {
        label: "Aurora",
        stops: [
            "#d8f3dc",
            "#74c69d",
            "#40916c",
            "#3a86a8",
            "#5e548e",
            "#231942"
        ]
    },
    dusk: {
        label: "Dusk",
        stops: [
            "#b8c0ff",
            "#c8b6ff",
            "#e7c6ff",
            "#f4acb7",
            "#9d5c63",
            "#4a2545"
        ]
    },
    ember: {
        label: "Ember",
        stops: [
            "#ffea8a",
            "#ffbe55",
            "#ff8c42",
            "#e04f33",
            "#a4243b",
            "#4a1020"
        ]
    }
}

export const DEFAULT_GRADIENT = "sunset"
export const GRADIENT_NAMES = Object.keys(GRADIENTS)

function hexToRgb(hex) {
    const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
    if (!match) return { r: 255, g: 255, b: 255 }
    return {
        r: parseInt(match[1], 16),
        g: parseInt(match[2], 16),
        b: parseInt(match[3], 16)
    }
}

function rgbToHex(r, g, b) {
    const toHex = (value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0")
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

export function resolveGradient(gradient) {
    if (Array.isArray(gradient) && gradient.length > 0) {
        return { name: "custom", label: "Custom", stops: gradient }
    }
    const name = typeof gradient === "string" && GRADIENTS[gradient]
        ? gradient
        : DEFAULT_GRADIENT
    return { name, ...GRADIENTS[name] }
}

export function sampleGradient(stops, t) {
    if (!stops || stops.length === 0) return "#ffffff"
    if (stops.length === 1) return stops[0]

    const clamped = Math.max(0, Math.min(1, t))
    const scaled = clamped * (stops.length - 1)
    const index = Math.floor(scaled)
    const nextIndex = Math.min(stops.length - 1, index + 1)
    const factor = scaled - index

    const start = hexToRgb(stops[index])
    const end = hexToRgb(stops[nextIndex])

    return rgbToHex(
        start.r + (end.r - start.r) * factor,
        start.g + (end.g - start.g) * factor,
        start.b + (end.b - start.b) * factor
    )
}
