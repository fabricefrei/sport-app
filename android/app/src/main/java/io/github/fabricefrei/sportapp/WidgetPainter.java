package io.github.fabricefrei.sportapp;

import android.content.Context;
import android.content.res.Resources;
import android.graphics.Bitmap;
import android.graphics.BitmapShader;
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

    // The pictures of a movement (frontend/js/components/sport-art/still.js) are 176 high and may differ in width: they are
    // laid at the right edge, and all measures count from there. The person is about 116 away and reaches 80 to each side.
    private static final float ART_H = 176f, PERSON_X = 116f, PERSON_R = 80f;
    private static final float FIGURE_W = 224f; // the moving figures (scripts/build_widget_animations.mjs)
    static final int LARGE_W = 260, LARGE_H = 200;

    private static final Map<String, Typeface> FONTS = new HashMap<>();

    private final Context context;
    private final JSONObject state;
    private final JSONObject colours;
    private JSONObject ofKind; // the entry's own ground in a theme with colours per kind of training, else null
    private final Bitmap bitmap;
    private final Canvas canvas;
    private final float w, h, scale;

    WidgetPainter(Context context, JSONObject state, boolean night, float w, float h, float scale) {
        this.context = context;
        this.state = state;
        this.w = w;
        this.h = h;
        this.scale = scale;
        JSONObject found = state.optJSONObject(night ? "dark" : "light");
        colours = found == null ? new JSONObject() : found;
        bitmap = Bitmap.createBitmap(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), Bitmap.Config.ARGB_8888);
        canvas = new Canvas(bitmap);
        canvas.scale(scale, scale);
    }

    static boolean isLarge(float w, float h) {
        return w >= LARGE_W && h >= LARGE_H;
    }

    // ---- Today: the bird's full colour, the picture, the training

    /**
     * The widget as a picture, and where the moving figure lies over it (dp), if it has one: the picture then brings the
     * landscape without the person.
     */
    static final class Today {
        Bitmap picture;
        RectF figure;
    }

    /** `art` = the movement's picture, or null; `moves` = a figure comes over it, with a pale sun behind it until there is a picture. */
    Today today(JSONObject entry, Bitmap art, boolean moves) {
        JSONObject kinds = state.optJSONObject("kinds");
        ofKind = kinds == null ? null : kinds.optJSONObject(entry.optString("kind", "rest"));
        Paint ground = new Paint(Paint.ANTI_ALIAS_FLAG);
        ground.setShader(new LinearGradient(w * 0.15f, 0, w * 0.85f, h, colour("from", 0xFFA347C9), colour("to", 0xFF5B1391), Shader.TileMode.CLAMP));
        float corner = corner();
        canvas.drawRoundRect(new RectF(0, 0, w, h), corner, corner, ground);

        String title = entry.optString("title");
        float reach = reach(WidgetData.figure(state, entry).replace("Flat", ""));
        String tag = entry.optString("tag");
        int white = Color.WHITE;
        int quiet = 0xDBFFFFFF;
        JSONObject button = entry.optJSONObject("button");
        List<Words> words = new ArrayList<>();
        float artRight = w;
        float artTop = 0;
        float artH = 0;
        if (isLarge(w, h)) {
            artH = Math.min(180, h - 88);
            words.add(new Words(tag, w - 40, font(false, 600), 13, quiet, 1).at(20, 18));
            float bottom = h - 18;
            if (button != null) {
                RectF pill = new RectF(20, bottom - 50, w - 20, bottom);
                canvas.drawRoundRect(pill, 25, 25, fill(white));
                centred(button.optString("label"), pill, font(false, 600), 17, colour("to", 0xFF5B1391));
                bottom -= 62;
            }
            Words meta = new Words(entry.optString("meta"), w - 40, font(false, 400), 14, quiet, 1);
            Words head = title(title, Math.max(150, w - reach * artH / ART_H - 28), 28, 2);
            words.add(meta.at(20, bottom - meta.high));
            words.add(head.at(20, bottom - meta.high - 3 - head.high));
        } else {
            boolean narrow = w < LARGE_W;
            boolean tall = narrow && h >= LARGE_H;
            float left = narrow ? 16 : 20;
            float wide = w - 28;
            if (!narrow) {
                artH = h;
                wide = Math.max(120, Math.min(w - reach * h / ART_H - 30, 215));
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
                artRight = w / 2 + PERSON_X * artH / ART_H + 2;
            }
        }

        Today made = new Today();
        made.picture = bitmap;
        float unit = artH / ART_H;
        if (artH > 0 && art != null) {
            art(art, new RectF(artRight - artH * art.getWidth() / art.getHeight(), artTop, artRight, artTop + artH), corner);
        } else if (artH > 0 && moves) {
            canvas.drawCircle(artRight - 152 * unit, artTop + 57 * unit, 42 * unit, fill(0x40FFFFFF)); // as in ink/sun.js
        }
        if (artH > 0 && moves) made.figure = new RectF(artRight - FIGURE_W * unit, artTop, artRight, artTop + artH);
        for (Words one : words) one.draw(canvas);
        return made;
    }

    /** How far a movement's picture reaches to the left: the tick, the water and the oar go beyond the person. */
    private static float reach(String movement) {
        switch (movement) {
            case "done":
            case "swim": return 218f;
            case "row": return 209f;
            default: return PERSON_X + PERSON_R;
        }
    }

    /** A title of two parts ("Long ride · Zone 2") breaks between them, when it has to break. */
    private Words title(String title, float wide, float size, int lines) {
        Words whole = new Words(title, wide, font(true, 0), size, Color.WHITE, lines);
        if (whole.lines < 2 || !whole.text.contains(" · ")) return whole;
        String parts = whole.text.replaceFirst(" · ", "\n");
        Words broken = new Words(parts, wide, font(true, 0), size, Color.WHITE, lines);
        return broken.text.equals(parts) ? broken : whole;
    }

    /** Lays a picture into the widget's rounded corners. It runs out softly at the bottom where the widget goes on below. */
    private void art(Bitmap art, RectF at, float corner) {
        BitmapShader shader = new BitmapShader(art, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
        Matrix place = new Matrix();
        place.setScale(at.width() / art.getWidth(), at.height() / art.getHeight());
        place.postTranslate(at.left, at.top);
        shader.setLocalMatrix(place);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        paint.setShader(shader);
        RectF seen = new RectF(Math.max(0, at.left), at.top, Math.min(w, at.right), at.bottom);
        canvas.saveLayer(seen, null);
        canvas.clipRect(seen);
        canvas.drawRoundRect(new RectF(0, 0, w, h), corner, corner, paint);
        if (at.bottom < h - 1) {
            Paint out = new Paint();
            out.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.DST_IN));
            out.setShader(new LinearGradient(0, at.bottom - at.height() * 0.2f, 0, at.bottom, Color.BLACK, Color.TRANSPARENT, Shader.TileMode.CLAMP));
            canvas.drawRect(seen, out);
        }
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
            label.at(x, pill.centerY() - label.high / 2).draw(canvas);
        } else {
            Words label = new Words(quick.optString("label"), wide, font(false, 600), 17, on, 1);
            Words sub = new Words(quick.optString("sub"), wide, font(false, 400), 14, on, 1);
            float at = pill.centerY() - (label.high + sub.high) / 2;
            label.at(x, at).draw(canvas);
            sub.at(x, at + label.high).draw(canvas);
        }
        float centre = w - pad - inner / 2;
        canvas.drawCircle(centre, pill.centerY(), inner / 2, fill(colour("accentWeak", 0xFFF2E5FF)));
        icon(coach ? R.drawable.widget_sparkles : R.drawable.widget_progress, centre - 13, pill.centerY() - 13, 26, colour("accentStrong", 0xFF671797));
        return bitmap;
    }

    // ---- small things

    private int colour(String name, int otherwise) {
        try {
            return Color.parseColor(ofKind != null && ofKind.has(name) ? ofKind.optString(name) : colours.optString(name));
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

    /**
     * A text with its measures: known before it is drawn, so that the picture can make room for it. It says only as much
     * as there is room for in whole words (FittingText); a single word too long for its line is written smaller.
     */
    private final class Words {
        final String text; // what is shown
        final float wide, high;
        final int lines;
        private final StaticLayout layout;
        private float x, y;

        Words(String text, float most, Typeface font, float size, int colour, int mostLines) {
            // Follows the phone's text size, as far as the widget has room for it.
            float full = size * Math.max(0.9f, Math.min(1.15f, context.getResources().getConfiguration().fontScale));
            String shown = text;
            StaticLayout fitting = null;
            for (String one : FittingText.shorter(text)) {
                // Rather two words a little smaller than one alone ("Full" of "Full stretch").
                if (one.indexOf(' ') < 0 && shown.indexOf(' ') > 0) fitting = smaller(shown, most, font, full, colour, mostLines, 0.8f);
                if (fitting != null) break;
                shown = one;
                StaticLayout tried = lay(one, most, font, full, colour, mostLines);
                if (fits(tried, mostLines)) fitting = tried;
                if (fitting != null) break;
            }
            if (fitting == null) fitting = smaller(shown, most, font, full, colour, mostLines, 0.4f);
            if (fitting == null) fitting = lay(shown, most, font, full * 0.4f, colour, mostLines);
            this.text = shown;
            layout = fitting;
            lines = Math.min(mostLines, layout.getLineCount());
            float widest = 0;
            for (int i = 0; i < lines; i++) widest = Math.max(widest, layout.getLineWidth(i));
            wide = widest;
            high = text.isEmpty() ? 0 : layout.getHeight();
        }

        private StaticLayout lay(String text, float most, Typeface font, float size, int colour, int mostLines) {
            TextPaint paint = new TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
            paint.setTypeface(font);
            paint.setTextSize(size);
            paint.setColor(colour);
            return StaticLayout.Builder.obtain(text, 0, text.length(), paint, Math.max(1, (int) most))
                    .setAlignment(Layout.Alignment.ALIGN_NORMAL).setIncludePad(false).setLineSpacing(0, mostLines > 1 ? 0.95f : 1f)
                    .build();
        }

        /** The text in the largest size that fits, not under `least` of the full one; null when none does. */
        private StaticLayout smaller(String text, float most, Typeface font, float full, int colour, int mostLines, float least) {
            for (float share = 0.95f; share > least - 0.01f; share -= 0.05f) {
                StaticLayout tried = lay(text, most, font, full * share, colour, mostLines);
                if (fits(tried, mostLines)) return tried;
            }
            return null;
        }

        /** Every word whole, and no more lines than there is room for. */
        private boolean fits(StaticLayout tried, int mostLines) {
            if (tried.getLineCount() > mostLines) return false;
            CharSequence all = tried.getText();
            for (int i = 1; i < tried.getLineCount(); i++) {
                int at = tried.getLineStart(i);
                if (Character.isLetterOrDigit(all.charAt(at - 1)) && Character.isLetterOrDigit(all.charAt(at))) return false;
            }
            return true;
        }

        Words at(float x, float y) {
            this.x = x;
            this.y = y;
            return this;
        }

        void draw(Canvas on) {
            on.save();
            on.translate(x, y);
            layout.draw(on);
            on.restore();
        }
    }

    private void centred(String text, RectF box, Typeface font, float size, int colour) {
        Words words = new Words(text, box.width() - 32, font, size, colour, 1);
        words.at(box.centerX() - words.wide / 2, box.centerY() - words.high / 2).draw(canvas);
    }
}
