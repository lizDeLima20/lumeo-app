package com.lumeo.reader;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.os.Build;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.Inet4Address;
import java.net.Inet6Address;

/**
 * The network the device is on, for "Copiar diagnóstico": Wi-Fi or mobile data, whether Android
 * validated it as reaching the internet, IPv4/IPv6 and Private DNS. No address, network name or
 * DNS server is returned, only what kind of network it is.
 */
@CapacitorPlugin(name = "NetworkDiagnostics")
public class NetworkDiagnosticsPlugin extends Plugin {
    private static final String DOWNLOAD_TAG = "LumeoDownload";
    private ConnectivityManager.NetworkCallback watcher;

    @PluginMethod
    public void snapshot(PluginCall call) {
        call.resolve(describe(getContext()));
    }

    /** One line in Android's log for a download step: an event name and codes only (the app never
     *  sends a file name, a link or anything personal here). Visible with: adb logcat -s LumeoDownload */
    @PluginMethod
    public void log(PluginCall call) {
        String event = call.getString("event", "");
        if (event == null || !event.matches("[A-Z_]{3,60}")) { call.reject("Evento inválido.", "INVALID_EVENT"); return; }
        JSObject data = call.getObject("data", new JSObject());
        String text = data == null ? "{}" : data.toString();
        Log.i(DOWNLOAD_TAG, event + " " + (text.length() > 600 ? text.substring(0, 600) : text));
        call.resolve();
    }

    /** Tells the app when the network changes (Wi-Fi <-> mobile data, lost, back): a download waiting
     *  for the connection resumes as soon as one is there, whatever it is. */
    @Override
    public void load() {
        ConnectivityManager manager = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (manager == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        watcher = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network network) { changed("available"); }
            @Override public void onLost(Network network) { changed("lost"); }
            @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities capabilities) { changed("changed"); }
        };
        try { manager.registerDefaultNetworkCallback(watcher); } catch (RuntimeException error) { watcher = null; }
    }

    private void changed(String reason) {
        JSObject value = describe(getContext());
        value.put("reason", reason);
        notifyListeners("change", value);
    }

    @Override
    protected void handleOnDestroy() {
        ConnectivityManager manager = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (manager != null && watcher != null) { try { manager.unregisterNetworkCallback(watcher); } catch (RuntimeException ignored) { } }
        watcher = null;
        super.handleOnDestroy();
    }

    static JSObject describe(Context context) {
        JSObject result = new JSObject();
        result.put("sdk", Build.VERSION.SDK_INT);
        try {
            ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            Network network = manager == null ? null : manager.getActiveNetwork();
            NetworkCapabilities capabilities = network == null ? null : manager.getNetworkCapabilities(network);
            if (capabilities == null) { result.put("transport", "none"); return result; }
            result.put("transport", transport(capabilities));
            result.put("vpn", capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN));
            result.put("validated", capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED));
            result.put("captivePortal", capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL));
            result.put("metered", !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED));
            LinkProperties link = manager.getLinkProperties(network);
            if (link != null) {
                boolean ipv4 = false, ipv6 = false, ipv6Route = false;
                for (LinkAddress address : link.getLinkAddresses()) {
                    if (address.getAddress() instanceof Inet4Address) ipv4 = true;
                    else if (address.getAddress() instanceof Inet6Address && isGlobal((Inet6Address) address.getAddress())) ipv6 = true;
                }
                for (RouteInfo route : link.getRoutes()) {
                    if (route.isDefaultRoute() && route.getDestination().getAddress() instanceof Inet6Address) ipv6Route = true;
                }
                result.put("ipv4", ipv4);
                result.put("ipv6", ipv6 && ipv6Route);
                result.put("dnsServers", link.getDnsServers().size());
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    result.put("privateDns", link.isPrivateDnsActive() ? (link.getPrivateDnsServerName() != null ? "strict" : "opportunistic") : "off");
                }
            }
        } catch (RuntimeException error) {
            result.put("error", error.getClass().getSimpleName());
        }
        return result;
    }

    static String transport(NetworkCapabilities capabilities) {
        if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return "wifi";
        if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return "cellular";
        if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) return "ethernet";
        if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return "vpn";
        return "other";
    }

    private static boolean isGlobal(Inet6Address address) {
        return !address.isLinkLocalAddress() && !address.isSiteLocalAddress() && !address.isLoopbackAddress() && (address.getAddress()[0] & 0xfe) != 0xfc;
    }
}
