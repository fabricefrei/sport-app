package io.github.fabricefrei.sportapp;

import android.content.Context;
import android.content.res.Resources;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.BlurMaskFilter;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.text.Layout;
import android.text.StaticLayout;
import android.text.TextPaint;
import android.text.TextUtils;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Draws the two widgets as pictures, measures in dp. A widget cannot use the app's own fonts or colours chosen at run
 * time for a gradient, a picture can. What can be tapped lies over it (res/layout/widget_*.xml), so the measures of
 * the buttons here and there belong together.
 */
final class WidgetPainter {

    // The picture of a movement (frontend/js/components/sport-art/still.js): 384 x 176, the circle around x 268, 80 to each side.
    private static final float ART_W = 384f, ART_H = 176f, RING_X = 268f, RING_R = 80f;
    static final int LARGE_W = 260, LARGE_H = 200;

    private static final Map<String, Typeface> FONTS = new HashMap<>();

    private final Context context;
    private final JSONObject state;
    private final JSONObject colours;
    private final Bitmap bitmap;
    private final Canvas canvas;
    private final float w, h;

    WidgetPainter(Context context, JSONObject state, boolean night, float w, float h, float scale) {
        this.context = context;
        this.state = state;
        this.w = w;
        this.h = h;
        JSONObject found = state.optJSONObject(night ? "dark" : "light");
        colours = found == null ? new JSONObject() : found;
        bitmap = Bitmap.createBitmap(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), Bitmap.Config.ARGB_8888);
        canvas = new Canvas(bitmap);
        canvas.scale(scale, scale);
    }

    static boolean isLarge(float w, float h) {
        return w >= LARGE_W && h >= LARGE_H;
    }

    // ---- Today: the bird's full colour, the white figure, the training

    Bitmap today(JSONObject entry, Bitmap art) {
        Paint ground = new Paint(Paint.ANTI_ALIAS_FLAG);
        ground.setShader(new LinearGradient(w * 0.15f, 0, w * 0.85f, h, colour("from", 0xFFA347C9), colour("to", 0xFF5B1391), Shader.TileMode.CLAMP));
        float corner = corner();
        canvas.drawRoundRect(new RectF(0, 0, w, h), corner, corner, ground);

        String title = entry.optString("title");
        String tag = entry.optString("tag");
        int white = Color.WHITE;
        int quiet = 0xDBFFFFFF;
        JSONObject button = entry.optJSONObject("button");
        List<Words> words = new ArrayList<>();
        float artLeft = 0;
        float artTop = 0;
        float artH = 0;
        if (isLarge(w, h)) {
            artH = Math.min(180, h - 88);
            artLeft = w - artH * ART_W / ART_H;
            words.add(new Words(tag, w - 40, font(false, 600), 13, quiet, 1).at(20, 18));
            float bottom = h - 18;
            if (button != null) {
                RectF pill = new RectF(20, bottom - 50, w - 20, bottom);
                canvas.drawRoundRect(pill, 25, 25, fill(white));
                centred(button.optString("label"), pill, font(false, 600), 17, colour("to", 0xFF5B1391));
                bottom -= 62;
            }
            Words meta = new Words(entry.optString("meta"), w - 40, font(false, 400), 14, quiet, 1);
            Words head = title(title, Math.max(150, artLeft + (RING_X - RING_R) * artH / ART_H - 28), 28, 2);
            words.add(meta.at(20, bottom - meta.high));
            words.add(head.at(20, bottom - meta.high - 3 - head.high));
        } else {
            boolean narrow = w < LARGE_W;
            boolean tall = narrow && h >= LARGE_H;
            float left = narrow ? 16 : 20;
            float wide = w - 28;
            if (!narrow) {
                artH = h;
                artLeft = w - h * ART_W / ART_H;
                wide = Math.max(120, Math.min(artLeft + (RING_X - RING_R) * h / ART_H - 30, 215));
            }
            Words small = new Words(tag, wide, font(false, 600), 13, quiet, 1);
            Words meta = new Words(entry.optString(narrow ? "short" : "meta"), wide + (narrow ? 0 : 12), font(false, 400), 14, quiet, 1);
            Words head = title(title, wide, 23, 2);
            if (small.high + head.high + meta.high + 8 > h - 16) head = title(title, wide, 23, 1);
            float block = small.high + head.high + meta.high + 8;
            float top = tall ? h - 16 - block : (h - block) / 2;
            words.add(small.at(left, top));
            words.add(head.at(left, top + small.high + 4));
            words.add(meta.at(left, top + small.high + head.high + 8));
            if (tall) {
                artTop = 4;
                artH = Math.min(w * 0.92f, top - 2);
                artLeft = w / 2 - RING_X * artH / ART_H + 2;
            }
        }
        if (art != null && artH > 0) art(art, artLeft, artTop, artH, corner, words);
        for (Words one : words) one.draw();
        return bitmap;
    }

    /** A title of two parts ("Long ride · Zone 2") breaks between them, when it has to break. */
    private Words title(String title, float wide, float size, int lines) {
        Words whole = new Words(title, wide, font(true, 0), size, Color.WHITE, lines);
        return whole.lines > 1 && title.contains(" · ")
                ? new Words(title.replaceFirst(" · ", "\n"), wide, font(true, 0), size, Color.WHITE, lines) : whole;
    }

    /** Lays the movement's picture into the widget's rounded corners. No bird flies through the words. */
    private void art(Bitmap art, float left, float top, float height, float corner, List<Words> words) {
        float wide = ART_W * height / ART_H;
        BitmapShader shader = new BitmapShader(art, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
        Matrix place = new Matrix();
        place.setScale(wide / art.getWidth(), height / art.getHeight());
        place.postTranslate(left, top);
        shader.setLocalMatrix(place);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        paint.setShader(shader);
        Paint away = fill(Color.BLACK);
        away.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.DST_OUT));
        away.setMaskFilter(new BlurMaskFilter(5, BlurMaskFilter.Blur.NORMAL));
        canvas.saveLayer(0, 0, w, h, null);
        canvas.save();
        canvas.clipRect(Math.max(0, left), top, Math.min(w, left + wide), top + height);
        canvas.drawRoundRect(new RectF(0, 0, w, h), corner, corner, paint);
        canvas.restore();
        for (Words one : words) canvas.drawRoundRect(new RectF(one.x - 4, one.y, one.x + one.wide + 5, one.y + one.high), 6, 6, away);
        canvas.restore();
    }

    // ---- Quick start: the island with Start and the coach

    Bitmap quick(JSONObject quick, boolean coach) {
        float high = Math.min(80, h);
        float top = (h - high) / 2;
        float pad = high / 10;
        float inner = high - 2 * pad;
        canvas.drawRoundRect(new RectF(0, top, w, top + high), high / 2, high / 2, fill(colour("surface", Color.WHITE)));
        RectF pill = new RectF(pad, top + pad, w - 2 * pad - inner, top + pad + inner);
        canvas.drawRoundRect(pill, inner / 2, inner / 2, fill(colour("accent", 0xFF8138B4)));
        int on = colour("onAccent", Color.WHITE);
        boolean small = pill.width() < 170;
        float icon = small ? 22 : 26;
        float x = pill.left + (small ? 16 : 22);
        icon(quick.optBoolean("starts") ? R.drawable.widget_play : R.drawable.widget_calendar, x, pill.centerY() - icon / 2, icon, on);
        x += icon + (small ? 5 : 14);
        float wide = pill.right - x - (small ? 6 : 20);
        if (small) {
            Words label = new Words(quick.optString("label"), wide, font(false, 600), 17, on, 1);
            label.at(x, pill.centerY() - label.high / 2).draw();
        } else {
            Words label = new Words(quick.optString("label"), wide, font(false, 600), 17, on, 1);
            Words sub = new Words(quick.optString("sub"), wide, font(false, 400), 14, on, 1);
            float at = pill.centerY() - (label.high + sub.high) / 2;
            label.at(x, at).draw();
            sub.at(x, at + label.high).draw();
        }
        float centre = w - pad - inner / 2;
        canvas.drawCircle(centre, pill.centerY(), inner / 2, fill(colour("accentWeak", 0xFFF2E5FF)));
        icon(coach ? R.drawable.widget_sparkles : R.drawable.widget_progress, centre - 13, pill.centerY() - 13, 26, colour("accentStrong", 0xFF671797));
        return bitmap;
    }

    // ---- small things

    private int colour(String name, int otherwise) {
        try {
            return Color.parseColor(colours.optString(name));
        } catch (IllegalArgumentException | StringIndexOutOfBoundsException e) {
            return otherwise;
        }
    }

    private Paint fill(int colour) {
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(colour);
        return paint;
    }

    /** The corner Android gives every widget since version 12. */
    private float corner() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return 24;
        Resources res = context.getResources();
        return res.getDimension(android.R.dimen.system_app_widget_background_radius) / res.getDisplayMetrics().density;
    }

    private void icon(int id, float x, float y, float size, int colour) {
        Drawable drawable = context.getDrawable(id);
        if (drawable == null) return;
        drawable = drawable.mutate();
        drawable.setTint(colour);
        canvas.save();
        canvas.translate(x, y);
        canvas.scale(size / 24, size / 24);
        drawable.setBounds(0, 0, 24, 24);
        drawable.draw(canvas);
        canvas.restore();
    }

    /** The theme's font (assets/fonts, the web app's fonts as TrueType), for titles its display font and weight. */
    private Typeface font(boolean display, int weight) {
        String family = state.optString(display ? "displayFont" : "font", "Outfit");
        int heavy = display ? state.optInt("displayWeight", 600) : weight;
        String file = "fonts/" + family.toLowerCase(Locale.ROOT).replace(' ', '-') + ".ttf";
        synchronized (FONTS) {
            Typeface known = FONTS.get(file + heavy);
            if (known != null) return known;
            Typeface made = null;
            try {
                made = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? new Typeface.Builder(context.getAssets(), file).setFontVariationSettings("'wght' " + heavy).build()
                        : Typeface.createFromAsset(context.getAssets(), file);
            } catch (RuntimeException ignored) {
                // A theme with a font this APK does not have yet: the phone's own.
            }
            if (made == null) made = heavy >= 600 ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT;
            FONTS.put(file + heavy, made);
            return made;
        }
    }

    /** A text with its measures: known before it is drawn, so that the picture can make room for it. */
    private final class Words {
        final float wide, high;
        final int lines;
        private final StaticLayout layout;
        private float x, y;

        Words(String text, float most, Typeface font, float size, int colour, int mostLines) {
            TextPaint paint = new TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
            paint.setTypeface(font);
            // Follows the phone's text size, as far as the widget has room for it.
            paint.setTextSize(size * Math.max(0.9f, Math.min(1.15f, context.getResources().getConfiguration().fontScale)));
            paint.setColor(colour);
            layout = StaticLayout.Builder.obtain(text, 0, text.length(), paint, Math.max(1, (int) most))
                    .setAlignment(Layout.Alignment.ALIGN_NORMAL).setIncludePad(false).setLineSpacing(0, mostLines > 1 ? 0.95f : 1f)
                    .setMaxLines(mostLines).setEllipsize(TextUtils.TruncateAt.END).build();
            lines = Math.min(mostLines, layout.getLineCount());
            float widest = 0;
            for (int i = 0; i < lines; i++) widest = Math.max(widest, layout.getLineWidth(i));
            wide = widest;
            high = text.isEmpty() ? 0 : layout.getHeight();
        }

        Words at(float x, float y) {
            this.x = x;
            this.y = y;
            return this;
        }

        void draw() {
            canvas.save();
            canvas.translate(x, y);
            layout.draw(canvas);
            canvas.restore();
        }
    }

    private void centred(String text, RectF box, Typeface font, float size, int colour) {
        Words words = new Words(text, box.width() - 32, font, size, colour, 1);
        words.at(box.centerX() - words.wide / 2, box.centerY() - words.high / 2).draw();
    }
}
