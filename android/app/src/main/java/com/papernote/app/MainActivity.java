package com.papernote.app;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.MotionEvent;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AlertDialog;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

/**
 * Forwards the S Pen side button to the web layer.
 *
 * WebView does not reliably report the stylus barrel button as PointerEvent.buttons, and Samsung
 * devices send strokes made while the button is held as their own actions (211/212/213), which
 * WebView drops entirely. We turn those into normal touch actions and publish the button state as
 * window.__spenBtn, which the reader checks to switch to the eraser.
 */
public class MainActivity extends BridgeActivity {
    private static final int SPEN_ACTION_DOWN = 211;
    private static final int SPEN_ACTION_UP = 212;
    private static final int SPEN_ACTION_MOVE = 213;
    private static final int SPEN_ACTION_CANCEL = 214;

    private boolean spenBtn = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView page = getBridge().getWebView();
        page.addJavascriptInterface(new SystemBars(), "PaperNoteNative");
        // Android 15+ draws apps under the system bars, where they cover our buttons and swallow taps.
        if (Build.VERSION.SDK_INT >= 35) {
            ViewCompat.setOnApplyWindowInsetsListener(page, (v, insets) -> {
                Insets b = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
                ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) v.getLayoutParams();
                lp.setMargins(b.left, b.top, b.right, b.bottom);
                v.setLayoutParams(lp);
                return WindowInsetsCompat.CONSUMED;
            });
        }
        // Back: the web app goes to the library from any other screen; on the library we ask before exiting.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView wv = getBridge() == null ? null : getBridge().getWebView();
                if (wv == null) { confirmExit(); return; }
                wv.evaluateJavascript("window.__papernoteBack ? window.__papernoteBack() : 'root'", result -> {
                    if (!"\"handled\"".equals(result)) confirmExit();
                });
            }
        });
    }

    /** Lets the page color the strips behind the status and navigation bars to match its theme. */
    private class SystemBars {
        @JavascriptInterface
        @SuppressWarnings("deprecation") // bar colors: ignored on Android 15+, where the window background shows through
        public void setBars(String color, boolean dark) {
            int c = Color.parseColor(color);
            runOnUiThread(() -> {
                getWindow().getDecorView().setBackgroundColor(c);
                getWindow().setStatusBarColor(c);
                if (Build.VERSION.SDK_INT >= 26) getWindow().setNavigationBarColor(c); // older: buttons are always white
                WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
                bars.setAppearanceLightStatusBars(!dark);
                bars.setAppearanceLightNavigationBars(!dark);
            });
        }
    }

    private void confirmExit() {
        new AlertDialog.Builder(this)
                .setMessage("PaperNote를 종료하시겠습니까?")
                .setPositiveButton("종료", (d, w) -> finish())
                .setNegativeButton("취소", null)
                .show();
    }

    private static boolean isStylus(MotionEvent ev) {
        int tool = ev.getToolType(0);
        return tool == MotionEvent.TOOL_TYPE_STYLUS || tool == MotionEvent.TOOL_TYPE_ERASER;
    }

    private static boolean buttonHeld(MotionEvent ev) {
        int b = ev.getButtonState();
        return (b & (MotionEvent.BUTTON_STYLUS_PRIMARY | MotionEvent.BUTTON_SECONDARY)) != 0
                || ev.getToolType(0) == MotionEvent.TOOL_TYPE_ERASER;
    }

    private void publish(boolean held) {
        if (held == spenBtn) return;
        spenBtn = held;
        if (getBridge() == null) return;
        WebView wv = getBridge().getWebView();
        if (wv != null) wv.evaluateJavascript("window.__spenBtn=" + held + ";", null);
    }

    /** True from the down of a stroke made with the side button held until its up. */
    private boolean buttonStroke = false;

    /**
     * Copy of a stylus event with the side button removed (and the eraser tool shown as a stylus).
     * With the button set, WebView treats the touch as its own gesture (text selection / right click)
     * and stops sending pointer events, so the page sees a plain pen and reads window.__spenBtn instead.
     */
    private static MotionEvent plainPen(MotionEvent ev, int action) {
        int n = ev.getPointerCount();
        MotionEvent.PointerProperties[] props = new MotionEvent.PointerProperties[n];
        MotionEvent.PointerCoords[] coords = new MotionEvent.PointerCoords[n];
        for (int i = 0; i < n; i++) {
            props[i] = new MotionEvent.PointerProperties();
            ev.getPointerProperties(i, props[i]);
            if (props[i].toolType == MotionEvent.TOOL_TYPE_ERASER) props[i].toolType = MotionEvent.TOOL_TYPE_STYLUS;
            coords[i] = new MotionEvent.PointerCoords();
        }
        int hs = ev.getHistorySize();
        for (int i = 0; i < n; i++) {
            if (hs > 0) ev.getHistoricalPointerCoords(i, 0, coords[i]);
            else ev.getPointerCoords(i, coords[i]); // no history (e.g. every down): asking for it throws
        }
        MotionEvent out = MotionEvent.obtain(ev.getDownTime(), hs > 0 ? ev.getHistoricalEventTime(0) : ev.getEventTime(),
                action, n, props, coords, ev.getMetaState(), 0, ev.getXPrecision(), ev.getYPrecision(),
                ev.getDeviceId(), ev.getEdgeFlags(), ev.getSource(), ev.getFlags());
        for (int h = 1; h <= hs; h++) {
            for (int i = 0; i < n; i++) {
                if (h < hs) ev.getHistoricalPointerCoords(i, h, coords[i]);
                else ev.getPointerCoords(i, coords[i]);
            }
            out.addBatch(h < hs ? ev.getHistoricalEventTime(h) : ev.getEventTime(), coords, ev.getMetaState());
        }
        return out;
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        if (!isStylus(ev)) return super.dispatchTouchEvent(ev);
        int action = ev.getActionMasked();
        boolean samsung = action >= SPEN_ACTION_DOWN && action <= SPEN_ACTION_CANCEL;
        if (samsung) {
            action = action == SPEN_ACTION_DOWN ? MotionEvent.ACTION_DOWN
                    : action == SPEN_ACTION_UP ? MotionEvent.ACTION_UP
                    : action == SPEN_ACTION_MOVE ? MotionEvent.ACTION_MOVE
                    : MotionEvent.ACTION_CANCEL;
        }
        if (action == MotionEvent.ACTION_DOWN) {
            buttonStroke = samsung || buttonHeld(ev);
            publish(buttonStroke); // before the down reaches the page, so it starts erasing
        }
        boolean handled;
        if (samsung || buttonStroke || buttonHeld(ev)) {
            MotionEvent plain = plainPen(ev, samsung ? action : ev.getAction()); // keep the pointer index of POINTER_DOWN/UP
            handled = super.dispatchTouchEvent(plain);
            plain.recycle();
        } else {
            handled = super.dispatchTouchEvent(ev);
        }
        if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) buttonStroke = false;
        return handled;
    }

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent ev) {
        // hover: lets the eraser cursor show before the pen touches the screen
        if (isStylus(ev) && ev.getActionMasked() == MotionEvent.ACTION_HOVER_MOVE) publish(buttonHeld(ev));
        return super.dispatchGenericMotionEvent(ev);
    }
}
