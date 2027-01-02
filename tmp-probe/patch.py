# A throwaway build: an invented strap, and every tone and word in the log
import re, sys
d = sys.argv[1] + '/'
def edit(f, a, b):
    s = open(d + f).read(); assert a in s, (f, a); open(d + f, 'w').write(s.replace(a, b, 1))
edit('MainActivity.java', '        /** The average of the strap in this workout, or 0. */', '        @JavascriptInterface public void fakeStrap(boolean on) { runOnUiThread(() -> HeartStrap.of(MainActivity.this).fake(on)); }\n\n        /** The average of the strap in this workout, or 0. */')
edit('HeartStrap.java', '    private void hear(int heard) {', """    private boolean faking;
    void fake(boolean on) {
        faking = on;
        if (!on) { connected = false; say(); return; }
        prefs.edit().putString(KEY_ID, "fake").putString(KEY_NAME, "Test strap").apply();
        handler.post(new Runnable() { public void run() { if (!faking) return; hear(161 + (int) (SystemClock.elapsedRealtime() / 3000 % 8)); handler.postDelayed(this, 1000); } });
    }

    private void hear(int heard) {""")
edit('RunSounds.java', '    void signal(String name, boolean sound) {', '    void signal(String name, boolean sound) {\n        android.util.Log.i("SPORTRUN", name);')
edit('RunSounds.java', '        words = () -> {\n            words = null;', '        words = () -> {\n            words = null;\n            android.util.Log.i("SPORTRUN", "says " + speaks + ": " + text);')
