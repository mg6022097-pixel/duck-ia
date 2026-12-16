package com.duckia.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Duck IA: una WebView que muestra el chat (assets) y un puente nativo que habla con
 * el servidor de IA local (Ollama). Al hacer las peticiones desde Java se evitan los
 * problemas de CORS y de contenido mixto (http dentro de una página).
 */
public class MainActivity extends Activity {

    private static final String BG = "#0b1220";
    private static final String START_URL = "file:///android_asset/index.html";

    private WebView webView;
    private final ConcurrentHashMap<String, HttpURLConnection> active = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Boolean> cancelled = new ConcurrentHashMap<>();

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        getWindow().setStatusBarColor(Color.parseColor(BG));
        getWindow().setNavigationBarColor(Color.parseColor(BG));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor(BG));
        setContentView(webView, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith("file:///android_asset/")) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (Exception ignored) {
                    // sin aplicación para abrir el enlace
                }
                return true;
            }
        });

        webView.addJavascriptInterface(new Bridge(), "Android");

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(START_URL);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        for (HttpURLConnection c : active.values()) {
            try {
                c.disconnect();
            } catch (Exception ignored) {
                // ya cerrada
            }
        }
        active.clear();
        if (webView != null) {
            webView.removeJavascriptInterface("Android");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /** Funciones que la página puede llamar como window.Android.* */
    private class Bridge {
        @JavascriptInterface
        public void request(final String id, final String method, final String url, final String body) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    perform(id, method, url, body);
                }
            }, "duck-http-" + id).start();
        }

        @JavascriptInterface
        public void cancel(String id) {
            HttpURLConnection c = active.get(id);
            if (c != null) {
                cancelled.put(id, Boolean.TRUE);
                try {
                    c.disconnect();
                } catch (Exception ignored) {
                    // ya cerrada
                }
            }
        }
    }

    private void perform(String id, String method, String urlStr, String body) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            String proto = url.getProtocol();
            if (!"http".equals(proto) && !"https".equals(proto)) {
                throw new IllegalArgumentException("La dirección debe empezar por http:// o https://");
            }
            conn = (HttpURLConnection) url.openConnection();
            active.put(id, conn);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(600000); // cargar un modelo grande puede tardar
            conn.setRequestMethod(method);
            conn.setRequestProperty("Accept", "application/json");

            if (body != null && !body.isEmpty()) {
                byte[] data = body.getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setFixedLengthStreamingMode(data.length);
                OutputStream os = conn.getOutputStream();
                try {
                    os.write(data);
                } finally {
                    os.close();
                }
            }

            int status = conn.getResponseCode();
            InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            StringBuilder err = new StringBuilder();
            if (in != null) {
                BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
                try {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        if (status >= 400) {
                            err.append(line);
                        } else {
                            emit("chunk", id, line);
                        }
                    }
                } finally {
                    reader.close();
                }
            }
            if (status >= 400) {
                emit("error", id, "HTTP " + status + " " + err);
            } else {
                emit("done", id, "");
            }
        } catch (Exception e) {
            if (cancelled.remove(id) != null) {
                emit("abort", id, "");
            } else {
                String msg = e.getMessage();
                emit("error", id, msg != null ? msg : e.getClass().getSimpleName());
            }
        } finally {
            active.remove(id);
            cancelled.remove(id);
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    /** Envía un evento a la página: window.__duck.<kind>(id, payload). */
    private void emit(String kind, String id, String payload) {
        final String js = "window.__duck && window.__duck." + kind + "("
                + JSONObject.quote(id) + "," + JSONObject.quote(payload) + ");";
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    webView.evaluateJavascript(js, null);
                }
            }
        });
    }
}
