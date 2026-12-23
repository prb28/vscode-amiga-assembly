/* global window */
// Drawings of the Amiga models, in SVG: amigaPicture(model) returns the markup of one
(function () {
    'use strict';

    const BEIGE = '#e9e2cf';
    const BEIGE_DARK = '#cfc6ae';
    const BEIGE_SHADOW = '#b7ad94';
    const KEY = '#f4efe2';
    const KEY_DARK = '#8f8b84';
    const OUTLINE = '#6f6857';

    /** Row of keys from x, the widths in key units */
    function keyRow(x, y, unit, height, widths, color) {
        let out = '';
        for (const w of widths) {
            out += `<rect x="${x + 0.6}" y="${y}" width="${w * unit - 1.2}" height="${height}" rx="1" fill="${color}" stroke="${BEIGE_SHADOW}" stroke-width="0.5"/>`;
            x += w * unit;
        }
        return out;
    }

    /** Keyboard of the wedge models: function keys, main block, cursor keys, and keypad */
    function keyboard(x, y, unit, numpad) {
        const h = unit * 0.9;
        let out = '';
        // Escape and the 10 function keys
        out += keyRow(x, y, unit, h * 0.8, [1], KEY_DARK);
        out += keyRow(x + unit * 1.5, y, unit, h * 0.8, [1.2, 1.2, 1.2, 1.2, 1.2], KEY_DARK);
        out += keyRow(x + unit * 7.8, y, unit, h * 0.8, [1.2, 1.2, 1.2, 1.2, 1.2], KEY_DARK);
        const top = y + unit * 1.1;
        out += keyRow(x, top, unit, h, [1.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1.5], KEY);
        out += keyRow(x, top + unit, unit, h, [1.5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.5], KEY);
        out += keyRow(x, top + unit * 2, unit, h, [1.8, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.2], KEY);
        out += keyRow(x, top + unit * 3, unit, h, [2.3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2.7], KEY);
        out += keyRow(x, top + unit * 4, unit, h, [1.5, 1.2, 9, 1.2, 1.5], KEY);
        // Cursor keys, between the main block and the keypad
        const cx = x + unit * 16.4;
        out += keyRow(cx + unit, top + unit * 3, unit, h, [1], KEY);
        out += keyRow(cx, top + unit * 4, unit, h, [1, 1, 1], KEY);
        out += keyRow(cx, top, unit, h, [1.5, 1.5], KEY_DARK);
        if (numpad) {
            const nx = x + unit * 19.8;
            for (let r = 0; r < 5; r++) {
                out += keyRow(nx, top + unit * r, unit, h, [1, 1, 1, 1], KEY);
            }
        }
        return out;
    }

    /** Lines of a vent grille */
    function grille(x, y, width, height, count) {
        let out = '';
        for (let i = 0; i < count; i++) {
            const lx = x + (i * width) / count;
            out += `<line x1="${lx}" y1="${y}" x2="${lx}" y2="${y + height}" stroke="${BEIGE_SHADOW}" stroke-width="1.2" stroke-linecap="round"/>`;
        }
        return out;
    }

    function label(x, y, text, color = OUTLINE) {
        return `<text x="${x}" y="${y}" font-family="Verdana, sans-serif" font-size="7" font-weight="bold" fill="${color}">${text}</text>`;
    }

    /** Computer in its keyboard: Amiga 500, 500+, 600, 1200 */
    function wedge({ width, numpad, name, vents, a1200 }) {
        const unit = 9.2;
        const x = (240 - width) / 2;
        const depth = a1200 ? 92 : 86;
        const y = 112 - depth;
        let out = '';
        // Shadow, side, front edge and top
        out += `<ellipse cx="120" cy="114" rx="${width / 2 + 6}" ry="5" fill="#000" opacity="0.15"/>`;
        out += `<path d="M${x} ${y + 6} L${x + width} ${y + 6} L${x + width} ${y + depth} L${x} ${y + depth} Z" fill="${BEIGE_DARK}" stroke="${OUTLINE}" stroke-width="1"/>`;
        out += `<path d="M${x + 3} ${y} L${x + width - 3} ${y} L${x + width} ${y + depth - 8} L${x} ${y + depth - 8} Z" fill="${BEIGE}" stroke="${OUTLINE}" stroke-width="1"/>`;
        // Flat area behind the keys, with its vents
        out += grille(x + width * 0.08, y + 6, width * 0.6, 10, vents);
        out += label(x + width * 0.74, y + 15, name);
        // Power and drive lights on the front edge
        out += `<rect x="${x + 12}" y="${y + depth - 5}" width="7" height="2.5" rx="1" fill="#3fbf5a"/>`;
        out += `<rect x="${x + 22}" y="${y + depth - 5}" width="7" height="2.5" rx="1" fill="#e0a030"/>`;
        // Floppy drive on the right side
        out += `<rect x="${x + width - 4}" y="${y + 40}" width="3" height="24" rx="1" fill="${OUTLINE}"/>`;
        const keysWidth = (numpad ? 23.8 : 19.4) * unit;
        out += keyboard(x + (width - keysWidth) / 2, y + (a1200 ? 28 : 24), unit, numpad);
        return out;
    }

    function monitor(x, y, width, height) {
        let out = '';
        out += `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="5" fill="${BEIGE}" stroke="${OUTLINE}"/>`;
        out += `<rect x="${x + 7}" y="${y + 6}" width="${width - 14}" height="${height - 16}" rx="4" fill="#20305a"/>`;
        // Workbench-like screen: title bar and a window
        out += `<rect x="${x + 9}" y="${y + 8}" width="${width - 18}" height="5" fill="#9aa9c8"/>`;
        out += `<rect x="${x + 16}" y="${y + 18}" width="${(width - 18) * 0.55}" height="${(height - 16) * 0.45}" fill="#c4cde0" opacity="0.9"/>`;
        out += `<rect x="${x + 16}" y="${y + 18}" width="${(width - 18) * 0.55}" height="4" fill="#ff8a3a"/>`;
        out += `<circle cx="${x + width - 12}" cy="${y + height - 5}" r="1.6" fill="#3fbf5a"/>`;
        return out;
    }

    /** Desktop computers: Amiga 3000 and 4000, with their monitor and keyboard */
    function desktop({ name, bays, tall }) {
        let out = '';
        out += `<ellipse cx="120" cy="114" rx="100" ry="5" fill="#000" opacity="0.15"/>`;
        const top = tall ? 54 : 62;
        // Case: top face, then front face
        out += `<path d="M28 ${top} L212 ${top} L220 ${top + 8} L20 ${top + 8} Z" fill="${BEIGE}" stroke="${OUTLINE}"/>`;
        out += `<rect x="20" y="${top + 8}" width="200" height="${92 - top}" fill="${BEIGE_DARK}" stroke="${OUTLINE}"/>`;
        out += grille(30, top + 16, 60, 82 - top - 16, 12);
        for (let i = 0; i < bays; i++) {
            const by = top + 14 + i * 9;
            out += `<rect x="140" y="${by}" width="66" height="7" rx="1" fill="${BEIGE}" stroke="${BEIGE_SHADOW}"/>`;
            out += `<rect x="150" y="${by + 2.5}" width="40" height="2" fill="${OUTLINE}"/>`;
        }
        out += label(100, top + 20, name);
        out += `<circle cx="110" cy="${88}" r="1.8" fill="#3fbf5a"/>`;
        // Monitor on the case
        out += monitor(62, top - 52, 116, 52);
        // Keyboard in front
        out += `<path d="M40 100 L200 100 L206 112 L34 112 Z" fill="${BEIGE}" stroke="${OUTLINE}"/>`;
        for (let r = 0; r < 3; r++) {
            out += keyRow(44 - r * 2, 102 + r * 3.2, 6.2, 2.4, new Array(25).fill(1), KEY);
        }
        return out;
    }

    /** The console, its CD lid and its gamepad */
    function cd32() {
        const GREY = '#3b3d42';
        let out = '';
        out += `<ellipse cx="120" cy="114" rx="96" ry="5" fill="#000" opacity="0.18"/>`;
        out += `<path d="M30 40 Q30 28 44 28 L196 28 Q210 28 210 40 L214 98 Q214 106 204 106 L36 106 Q26 106 26 98 Z" fill="${GREY}" stroke="#1d1e21"/>`;
        out += `<circle cx="120" cy="66" r="34" fill="#2c2e32" stroke="#55585f" stroke-width="2"/>`;
        out += `<circle cx="120" cy="66" r="25" fill="url(#cd)" opacity="0.9"/>`;
        out += `<circle cx="120" cy="66" r="5" fill="#2c2e32"/>`;
        out += `<rect x="176" y="90" width="18" height="6" rx="3" fill="#55585f"/>`;
        out += `<circle cx="44" cy="94" r="2" fill="#3fbf5a"/>`;
        out += label(40, 42, 'CD32', '#c9c9c9');
        // Gamepad and its colored buttons
        out += `<path d="M160 104 Q160 92 172 92 L212 92 Q224 92 224 104 Q224 116 212 116 L172 116 Q160 116 160 104 Z" fill="#26272b" stroke="#111"/>`;
        out += `<path d="M172 101 h3 v-3 h3 v3 h3 v3 h-3 v3 h-3 v-3 h-3 Z" fill="#55585f"/>`;
        out += `<circle cx="204" cy="100" r="2.6" fill="#d23b3b"/><circle cx="210" cy="104" r="2.6" fill="#3b6fd2"/>`;
        out += `<circle cx="198" cy="104" r="2.6" fill="#3bb35a"/><circle cx="204" cy="108" r="2.6" fill="#e6c43a"/>`;
        return `<defs><radialGradient id="cd"><stop offset="0.2" stop-color="#f2f2f2"/><stop offset="0.55" stop-color="#9fd3ff"/><stop offset="0.75" stop-color="#e9b7ff"/><stop offset="1" stop-color="#c8c8c8"/></radialGradient></defs>` + out;
    }

    const DRAWINGS = {
        A500: () => wedge({ width: 228, numpad: true, name: 'A500', vents: 20 }),
        'A500+': () => wedge({ width: 228, numpad: true, name: 'A500+', vents: 20 }),
        A600: () => wedge({ width: 186, numpad: false, name: 'A600', vents: 14 }),
        A1200: () => wedge({ width: 232, numpad: true, name: 'A1200', vents: 26, a1200: true }),
        A3000: () => desktop({ name: 'A3000', bays: 2, tall: false }),
        A4000: () => desktop({ name: 'A4000', bays: 3, tall: true }),
        CD32: cd32
    };

    window.amigaPicture = function (model) {
        const draw = DRAWINGS[model];
        return `<svg viewBox="0 0 240 122" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${model}">${draw ? draw() : ''}</svg>`;
    };
})();
