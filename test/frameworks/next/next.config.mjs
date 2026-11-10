// The repository root has its own lockfile; keep Next.js from mistaking it for this app's root.
export default { turbopack: { root: import.meta.dirname }, outputFileTracingRoot: import.meta.dirname };
