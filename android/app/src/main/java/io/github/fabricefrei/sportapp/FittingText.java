package io.github.fabricefrei.sportapp;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * The shorter versions of a text for a place it is too long for, so that a widget shows whole words only and never
 * "hips, back, n…". What explains the name goes first ("Full stretch: hips, back, neck" becomes "Full stretch"), then
 * one word after the other from the end.
 */
final class FittingText {

    private static final String[] DETAILS = {": ", " · ", " (", " – ", " - "};
    /** Words that cannot stand at the end. */
    private static final Set<String> LEADS_ON = new HashSet<>(Arrays.asList("and", "or", "with", "for", "of", "the", "a", "an", "to", "in", "on", "at",
            "und", "oder", "mit", "für", "von", "der", "die", "das", "zu", "im", "am", "&", "+", "-", "–", "·", "/"));
    /** A number says nothing without them: "4x4 min" goes as one. */
    private static final Set<String> UNITS = new HashSet<>(Arrays.asList("min", "mins", "minutes", "h", "hours", "s", "sec", "seconds", "km", "m", "kg", "w",
            "sets", "reps", "rounds", "x", "×", "%"));

    private FittingText() {}

    /** The text itself, then ever shorter ones; the last is a single word. */
    static List<String> shorter(String text) {
        List<String> all = new ArrayList<>();
        String now = text.trim();
        all.add(now);
        for (String less = withoutDetail(now); less != null; less = withoutDetail(now)) all.add(now = less);
        for (String less = withoutWord(now); less != null; less = withoutWord(now)) all.add(now = less);
        return all;
    }

    private static String withoutDetail(String text) {
        int cut = -1;
        for (String mark : DETAILS) cut = Math.max(cut, text.lastIndexOf(mark));
        if (cut <= 0) return null;
        String rest = tidy(text.substring(0, cut));
        return rest.isEmpty() || rest.equals("Next") ? null : rest; // "Next: tomorrow, Long ride" is not a name with details
    }

    private static String withoutWord(String text) {
        int cut = text.lastIndexOf(' ');
        if (cut <= 0) return null;
        String gone = text.substring(cut + 1).toLowerCase(Locale.ROOT);
        String rest = tidy(text.substring(0, cut));
        int last = rest.lastIndexOf(' ');
        if (UNITS.contains(gone) && rest.substring(last + 1).matches("[\\d.,:x×–-]+")) rest = tidy(rest.substring(0, Math.max(0, last)));
        int name = rest.indexOf(", ");
        if (rest.startsWith("Next: ") && name > 0 && rest.indexOf(' ', name + 2) < 0) rest = rest.substring(0, name); // "Next: Friday, Full" is no name
        return rest.isEmpty() || rest.equals("Next") ? null : rest;
    }

    /** Without what leads on to the words that are gone. */
    private static String tidy(String text) {
        String now = text;
        while (true) {
            String before = now;
            now = now.replaceAll("[\\s,;:(·–-]+$", "");
            int last = now.lastIndexOf(' ');
            if (last > 0 && LEADS_ON.contains(now.substring(last + 1).toLowerCase(Locale.ROOT))) now = now.substring(0, last);
            if (now.equals(before)) return now;
        }
    }
}
