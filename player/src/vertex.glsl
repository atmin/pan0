// SPDX-License-Identifier: AGPL-3.0-or-later
attribute vec2 position;
varying vec2 screen;

void main() {
    gl_Position = vec4(position, 0.0, 1.0);
    screen = position;
}
