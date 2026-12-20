/** Sample-level DSP for the mixability measurement. Buffers are interleaved stereo Float32. */

/** Linkwitz–Riley 4th-order low-pass (two Butterworth biquads), per channel; `highPass` for the high-pass. */
export class LowPassLR4 {
    private b0: number; private b1: number; private b2: number; private a1: number; private a2: number;
    // [stage][channel] → [x1, x2, y1, y2]
    private z = [[[0, 0, 0, 0], [0, 0, 0, 0]], [[0, 0, 0, 0], [0, 0, 0, 0]]];
    constructor(fc: number, sr: number, highPass = false) {
        const w = 2 * Math.PI * fc / sr, cw = Math.cos(w), alpha = Math.sin(w) / (2 * Math.SQRT1_2);
        const a0 = 1 + alpha;
        if (highPass) { this.b0 = (1 + cw) / 2 / a0; this.b1 = -(1 + cw) / a0; }
        else { this.b0 = (1 - cw) / 2 / a0; this.b1 = (1 - cw) / a0; }
        this.b2 = this.b0;
        this.a1 = -2 * cw / a0; this.a2 = (1 - alpha) / a0;
    }
    /** Low band of `x` (interleaved stereo), written into `out`. */
    process(x: Float32Array, out: Float32Array): void {
        const { b0, b1, b2, a1, a2 } = this;
        for (let ch = 0; ch < 2; ch++) {
            for (let s = 0; s < 2; s++) {
                const z = this.z[s][ch];
                let [x1, x2, y1, y2] = z;
                const src = s === 0 ? x : out;
                for (let i = ch; i < x.length; i += 2) {
                    const xn = src[i];
                    const yn = b0 * xn + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
                    x2 = x1; x1 = xn; y2 = y1; y1 = yn;
                    out[i] = yn;
                }
                z[0] = x1; z[1] = x2; z[2] = y1; z[3] = y2;
            }
        }
    }
}
