// SPDX-License-Identifier: AGPL-3.0-or-later
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 screen;
uniform vec2 viewport;
uniform vec3 camera;
uniform vec4 bounds; // west, east, south, north in radians
uniform vec4 crop;
uniform vec2 background;
uniform sampler2D preview;
uniform sampler2D backdrop;
uniform sampler2D atlas;
uniform sampler2D lookup;
uniform bool tiled;
uniform vec4 geometry; // level width/height, tile edge, atlas edge

vec4 sampleWithTiles(vec2 uv) {
    vec2 dimensions = geometry.xy;
    float tile = geometry.z;
    vec2 pixel = uv * dimensions;
    vec2 grid = ceil(dimensions / tile);
    vec2 cell = min(floor(pixel/tile), grid-1.0);
    vec3 slot = texture2D(lookup, (cell + 0.5) / grid).rgb;
    if(slot.b < 0.5) return texture2D(preview, uv);
    vec2 limit = min(vec2(tile), dimensions - cell*tile);
    vec2 local = clamp(pixel - cell*tile, vec2(0.5), limit - 0.5);
    vec2 start = floor(slot.rg*255.0 + 0.5) * tile;
    return texture2D(atlas, (start + local) / geometry.w);
}

// Blend stereographic and perspective views through the landing transition.
vec2 project(vec2 p) {
    p *= viewport / max(viewport.x, viewport.y);
    float zoom = camera.z;
    float scale = 2.0 * zoom / (1.0 + dot(p,p));
    vec3 stereo = vec3(p*scale, scale - 1.0);
    vec3 perspective = vec3(p, zoom - 1.0);
    vec3 d = normalize(mix(stereo, perspective, smoothstep(1.6, 2.4, zoom)));

    float cy = cos(camera.x), sy = sin(camera.x);
    float cp = cos(camera.y), sp = sin(camera.y);
    d.yz = mat2(cp, sp, -sp, cp) * d.yz;
    d.xz = mat2(cy, -sy, sy, cy) * d.xz;
    return vec2(atan(d.z, d.x), asin(clamp(d.y, -1.0, 1.0)));
}

void main() {
    vec2 angles = project(screen);
    vec2 span = bounds.yw - bounds.xz;
    vec2 uv = (bounds.yw - angles) / span;
    vec2 edge = clamp(uv, crop.xz, crop.yw);
    if (all(equal(uv, edge))) {
        gl_FragColor = tiled ? sampleWithTiles(uv) : texture2D(preview, uv);
        return;
    }

    // The background starts at the crop's eastern edge and wraps once.
    // Measure the shorter way around the gap, even for an off-centre crop.
    const float turn = 6.28318530718;
    float x = mod(bounds.y - angles.x - crop.x * span.x, turn);
    float width = (crop.y - crop.x) * span.x;
    float dx = max(0.0, min(x - width, turn - x));
    if (x > width) edge.x = x - width < turn - x ? crop.y : crop.x;
    float dy = (edge.y - uv.y) * span.y;
    float separation = length(vec2(dx * cos(angles.y), dy));
    vec2 at = vec2(x / turn, 0.5 - angles.y * (2.0 / turn));
    vec3 fill = texture2D(backdrop, at).rgb;

    // Join the exact edge over the first fraction of a degree. Colour
    // grading falls off much more slowly so the sky has no dark rim.
    float feather = radians(0.15);
    if (dx > 0.0) feather = min(feather, 0.5 * (turn - width));
    float outside = length(vec2(dx, dy));
    if (outside < feather) {
        vec3 boundary = texture2D(preview, edge).rgb;
        fill = mix(boundary, fill, smoothstep(0.0, feather, outside));
    }
    float gray = dot(fill, vec3(0.299, 0.587, 0.114));
    vec3 shade = mix(fill, vec3(gray), background.y) * background.x;
    gl_FragColor = vec4(mix(fill, shade, smoothstep(0.0, radians(30.0), separation)), 1.0);
}
