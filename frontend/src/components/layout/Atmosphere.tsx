/**
 * Static cinematic layers behind the live particle network.
 * Pure black field, two barely-visible signal glows, vignette, faint scan sweep and film grain.
 */
export function Atmosphere() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      {/* Pure black field beneath the live network. */}
      <div className="absolute inset-0 bg-black" />

      {/* Barely-visible cyan pool behind the primary search interface. */}
      <div
        className="absolute inset-0 blur-3xl"
        style={{ background: 'radial-gradient(ellipse 52% 38% at 50% 42%, rgba(0,217,245,0.055), transparent 72%)' }}
      />
      <div
        className="absolute left-[8%] top-[8%] h-[55vh] w-[45vw] opacity-50 blur-3xl"
        style={{ background: 'radial-gradient(closest-side, rgba(0,217,245,0.055), transparent)' }}
      />
      <div
        className="absolute bottom-[6%] right-[5%] h-[45vh] w-[38vw] opacity-40 blur-3xl"
        style={{ background: 'radial-gradient(closest-side, rgba(255,49,87,0.035), transparent)' }}
      />

      {/* Slow horizontal scan band */}
      <div className="absolute inset-x-0 top-0 h-px animate-scan-y bg-gradient-to-r from-transparent via-cyan/25 to-transparent" />

      {/* Vignette keeps the centre readable */}
      <div
        className="absolute inset-0"
        style={{ background: 'radial-gradient(ellipse at center, transparent 38%, rgba(3,3,3,0.72) 100%)' }}
      />

      {/* Fine grain */}
      <div
        className="absolute inset-0 opacity-[0.035] mix-blend-overlay"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")",
        }}
      />
    </div>
  );
}
