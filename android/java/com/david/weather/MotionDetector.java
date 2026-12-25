package com.david.weather;

/**
 * Compares each frame's brightness, in a 16 x 12 grid, with the frame before it.
 * Each cell also learns how much it usually changes, so camera noise, a fan or a TV stops counting within a minute or so.
 */
class MotionDetector {
    private static final int COLS = 16, ROWS = 12;
    private int[] before;
    private final float[] usual = new float[COLS * ROWS];
    private int hits;

    /** @param luma a frame whose first w*h bytes are brightness, as in NV21; level 1 (low) to 3 (high) */
    boolean moved(byte[] luma, int w, int h, int level) {
        int[] now = new int[COLS * ROWS];
        int cw = w / COLS, ch = h / ROWS;
        for (int r = 0; r < ROWS; r++) for (int c = 0; c < COLS; c++) {
            int sum = 0, n = 0;
            for (int y = r * ch; y < (r + 1) * ch; y += 2) for (int x = c * cw; x < (c + 1) * cw; x += 2, n++) sum += luma[y * w + x] & 255;
            now[r * COLS + c] = sum / n;
        }
        int[] old = before;
        before = now;
        if (old == null) return false;
        // The typical change is the light in the room or the camera adjusting, not movement.
        int[] change = new int[now.length];
        for (int i = 0; i < now.length; i++) change[i] = now[i] - old[i];
        int[] sorted = change.clone();
        java.util.Arrays.sort(sorted);
        int light = sorted[sorted.length / 2];
        int needed = level >= 3 ? 6 : level == 2 ? 10 : 18, cells = 0;
        for (int r = 0; r < ROWS; r++) {
            // Mains lighting flickers in bands along the sensor's rows, so compare each cell with its own row.
            int[] row = java.util.Arrays.copyOfRange(change, r * COLS, (r + 1) * COLS);
            java.util.Arrays.sort(row);
            int band = row[COLS / 2];
            for (int c = 0; c < COLS; c++) {
                int i = r * COLS + c, d = Math.abs(change[i] - band);
                if (d >= Math.max(needed, 3 * usual[i])) cells++;
                usual[i] += (Math.min(d, 40) - usual[i]) / 100;
            }
        }
        // A light switch changes most of the grid at once and unevenly. Movement lasts more than one frame.
        boolean odd = cells >= (level >= 3 ? 2 : level == 2 ? 3 : 6) && Math.abs(light) < 12;
        hits = odd ? hits + 1 : 0;
        return hits >= 2;
    }
}
