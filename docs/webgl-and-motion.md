# WebGL, 3D & Motion Design

The visual direction of `mdanikhasan.com` draws from prior motion-graphics experience, pairing dark architectural typography with real-time 3D geometry and custom GLSL shaders while staying lightweight on phones and laptops.

## Homepage interactive chapters

- **Opening 3D identity sculpture:** A custom Blender-exported GLB geometry rendered with WebGL2 and Three.js, driven by pointer interaction, live quaternion telemetry, and interactive material controls (roughness, noise scale, and color).
- **Curved Selected Work gallery:** A horizontal/scroll-driven project showcase with keyboard arrow support, swipe controls, and synchronized project metadata.
- **Light About & Vision chapters:** Scroll-linked contrast transitions and custom shader backdrops dynamically loaded only as the visitor approaches below-the-fold sections.
- **Services & Lab spotlight:** Step-based service cards paired with a spotlight callout for Salty Steak and a looping contact invitation visual.

## Performance and device adaptation

- **Lazy module loading:** Below-the-fold chapter scripts and contact video logic load via `IntersectionObserver` rather than blocking initial page paint.
- **GPU tiering & DPR caps:** Device pixel ratio and rendering cost adapt to hardware capability so mid-range phones stay responsive.
- **Zero wasted background frames:** Rendering loops automatically pause when sections scroll out of view (`IntersectionObserver`) or when the browser tab is hidden (`visibilitychange`).
- **Lightweight interior pages:** Inner pages (`/about/`, `/work/`, `/writing/`, `/services/`, etc.) do not load Three.js at all; they use a minimal standalone WebGL2 shader backdrop.
- **Accessibility & fallbacks:** Reduced-motion preferences disable the intro loader and heavy animations automatically, and all content remains readable without JavaScript or WebGL.
