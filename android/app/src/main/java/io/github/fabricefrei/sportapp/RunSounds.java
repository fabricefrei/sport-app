package io.github.fabricefrei.sportapp;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Tones, buzzes and the voice of a running endurance workout, also while the phone is locked. The tones are those of the
 * web app (js/components/chime.js), made on the spot; music that plays gets quieter for them and goes on.
 */
final class RunSounds {
    private static final int RATE = 44100;
    private static final Map<String, double[][]> TONES = new HashMap<>(); // { frequency, start in s, length in s, how loud }
    private static final Map<String, long[]> BUZZ = new HashMap<>();

    static {
        TONES.put("tick", new double[][] { { 880, 0, 0.14, 0.35 } });
        TONES.put("hard", new double[][] { { 784, 0, 0.22, 0.5 }, { 988, 0.2, 0.22, 0.5 }, { 1319, 0.4, 0.9, 0.6 } });
        TONES.put("easy", new double[][] { { 784, 0, 0.25, 0.5 }, { 523, 0.24, 0.9, 0.5 } });
        TONES.put("end", new double[][] { { 784, 0, 1.2, 0.5 }, { 988, 0.3, 1.2, 0.5 }, { 1175, 0.6, 1.4, 0.5 }, { 1568, 0.9, 2.6, 0.6 } });
        BUZZ.put("tick", new long[] { 0, 60 });
        BUZZ.put("hard", new long[] { 0, 500, 120, 500 });
        BUZZ.put("easy", new long[] { 0, 120, 90, 120 });
        BUZZ.put("end", new long[] { 0, 180, 90, 180, 90, 260 });
    }

    // Like directions on the way: with the volume of the music, and into the headphones.
    private static final AudioAttributes SPOKEN = attributes(AudioAttributes.CONTENT_TYPE_SPEECH);
    private static final AudioAttributes TONE = attributes(AudioAttributes.CONTENT_TYPE_SONIFICATION);

    private static AudioAttributes attributes(int type) {
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE).setContentType(type).build();
    }

    private final Context context;
    private final AudioManager audio;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<String, short[]> made = new HashMap<>();
    private final Runnable letGo = this::letGo;
    private TextToSpeech voice;
    private boolean speaks; // the phone has a voice and it is ready
    private Object focus; // while the music is quieter
    private long holdUntil;
    private Runnable words; // what is about to be said
    private String late; // what was to be said before the voice was ready, as at the very start
    private long lateAt;

    RunSounds(Context context) {
        this.context = context;
        audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        voice = new TextToSpeech(context, status -> handler.post(() -> {
            if (voice == null || status != TextToSpeech.SUCCESS) return;
            int known = voice.setLanguage(Locale.US);
            speaks = known != TextToSpeech.LANG_MISSING_DATA && known != TextToSpeech.LANG_NOT_SUPPORTED;
            voice.setAudioAttributes(SPOKEN);
            String first = late;
            late = null;
            if (first != null && SystemClock.uptimeMillis() - lateAt < 5000) handler.post(() -> speak(first));
            voice.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String id) { }

                @Override
                public void onDone(String id) {
                    handler.post(() -> { holdUntil = 0; hold(250); });
                }

                @Override
                @SuppressWarnings("deprecation")
                public void onError(String id) {
                    onDone(id);
                }
            });
        }));
    }

    void signal(String name, boolean sound) {
        buzz(BUZZ.get(name));
        if (!sound) return;
        short[] tone = made.get(name);
        if (tone == null) made.put(name, tone = make(TONES.get(name)));
        long ms = tone.length * 1000L / RATE;
        hold("tick".equals(name) ? 1500 : ms);
        try {
            AudioTrack track = new AudioTrack.Builder().setAudioAttributes(TONE)
                    .setAudioFormat(new AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(RATE)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                    .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(tone.length * 2).build();
            track.write(tone, 0, tone.length);
            track.play();
            handler.postDelayed(track::release, ms + 400);
        } catch (RuntimeException ignored) {
            // No room for one more sound: the buzz says it too.
        }
    }

    void say(String text, long afterMs, boolean wanted) {
        if (words != null) handler.removeCallbacks(words);
        words = null;
        late = null;
        if (!wanted) return;
        words = () -> {
            words = null;
            speak(text);
        };
        handler.postDelayed(words, afterMs);
    }

    private void speak(String text) {
        if (!speaks) {
            late = text;
            lateAt = SystemClock.uptimeMillis();
            return;
        }
        hold(8000); // until it is said, see onDone
        voice.speak(text, TextToSpeech.QUEUE_FLUSH, new Bundle(), "run");
    }

    void hush() {
        if (words != null) handler.removeCallbacks(words);
        words = null;
        late = null;
        if (speaks) voice.stop();
    }

    /** After the last words. */
    void close() {
        handler.postDelayed(() -> {
            if (voice != null) voice.shutdown();
            voice = null;
            speaks = false;
            letGo();
        }, 6000);
    }

    private static short[] make(double[][] tones) {
        double ends = 0;
        for (double[] tone : tones) ends = Math.max(ends, tone[1] + tone[2]);
        double[] sum = new double[(int) ((ends + 0.05) * RATE)];
        for (double[] tone : tones) {
            int from = (int) (tone[1] * RATE), length = (int) (tone[2] * RATE), rise = RATE / 100;
            for (int k = 0; k < length && from + k < sum.length; k++) {
                double loud = k < rise ? 0.0001 * Math.pow(tone[3] / 0.0001, k / (double) rise)
                        : tone[3] * Math.pow(0.0001 / tone[3], (k - rise) / (double) (length - rise));
                sum[from + k] += loud * Math.sin(2 * Math.PI * tone[0] * k / RATE);
            }
        }
        short[] out = new short[sum.length];
        for (int k = 0; k < sum.length; k++) out[k] = (short) (Math.max(-1, Math.min(1, sum[k])) * 32000);
        return out;
    }

    @SuppressWarnings("deprecation")
    private void buzz(long[] pattern) {
        Vibrator vibrator = (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
        if (vibrator == null || !vibrator.hasVibrator()) return;
        // As an alarm, or the phone keeps still while it is locked or silent.
        AudioAttributes how = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1), how);
        else vibrator.vibrate(pattern, -1, how);
    }

    // ---- the music gets quieter

    @SuppressWarnings("deprecation")
    private void hold(long ms) {
        holdUntil = Math.max(holdUntil, SystemClock.uptimeMillis() + ms);
        handler.removeCallbacks(letGo);
        handler.postAtTime(letGo, holdUntil);
        if (focus != null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioFocusRequest request = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(SPOKEN).build();
            audio.requestAudioFocus(request);
            focus = request;
        } else {
            AudioManager.OnAudioFocusChangeListener listener = change -> { };
            audio.requestAudioFocus(listener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            focus = listener;
        }
    }

    @SuppressWarnings("deprecation")
    private void letGo() {
        holdUntil = 0;
        if (focus == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) audio.abandonAudioFocusRequest((AudioFocusRequest) focus);
        else audio.abandonAudioFocus((AudioManager.OnAudioFocusChangeListener) focus);
        focus = null;
    }
}
