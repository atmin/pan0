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
    vec2 angles = vec2(atan(d.z, d.x), asin(clamp(d.y, -1.0, 1.0)));
    return (bounds.yw - angles) / (bounds.yw - bounds.xz);
}

void main() {
    vec2 uv = project(screen);
    vec2 clamped = clamp(uv, crop.xz, crop.yw);
    vec4 colour = tiled ? sampleWithTiles(clamped) : texture2D(preview, clamped);
    float edge = smoothstep(0.0, 0.05, length(uv-clamped));
    if (edge > 0.0) {
        vec3 blurred = vec3(0.0);
        for (int i = -1; i <= 1; i++) {
            for (int j = -1; j <= 1; j++) {
                vec2 at = clamp(clamped + 0.012 * vec2(float(i),float(j)), crop.xz, crop.yw);
                blurred += texture2D(preview, at).rgb;
            }
        }
        blurred /= 9.0;
        float gray = dot(blurred,vec3(0.299,0.587,0.114));
        vec3 shade = mix(blurred,vec3(gray),background.y)*background.x;
        colour.rgb = mix(colour.rgb,shade,edge);
    }
    gl_FragColor = colour;
}
