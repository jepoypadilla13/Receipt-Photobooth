package com.sulyap.photobooth.plugins

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbManager
import android.os.Build
import android.util.Base64
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

private const val ACTION_USB_PERMISSION = "com.sulyap.photobooth.USB_PERMISSION"
private const val CHUNK_SIZE = 1024
private const val CHUNK_DELAY_MS = 5L
private const val TRANSFER_TIMEOUT_MS = 3000

@CapacitorPlugin(name = "UsbPrinter")
class UsbPrinterPlugin : Plugin() {

    private var usbManager: UsbManager? = null
    private var connection: UsbDeviceConnection? = null
    private var bulkOut: UsbEndpoint? = null
    private var connectedDevice: UsbDevice? = null

    // Remembered after a successful connect so the attach receiver knows what to reconnect.
    // Cleared only on explicit disconnect().
    private var targetVendorId: Int? = null
    private var targetProductId: Int? = null

    // Held across the async permission dialog so we can resolve it in the receiver.
    private var pendingConnectCall: PluginCall? = null

    private val permissionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != ACTION_USB_PERMISSION) return
            val call = pendingConnectCall ?: return
            pendingConnectCall = null

            val device: UsbDevice? =
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
                    intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
                else
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)

            val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
            if (!granted || device == null) {
                call.reject("USB permission denied")
                return
            }
            openDevice(call, device)
        }
    }

    private val attachDetachReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val device: UsbDevice =
                (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU)
                    intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
                else
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)) ?: return

            val vid = targetVendorId ?: return
            val pid = targetProductId ?: return
            if (device.vendorId != vid || device.productId != pid) return

            when (intent.action) {
                UsbManager.ACTION_USB_DEVICE_ATTACHED -> {
                    val manager = usbManager ?: return
                    if (!manager.hasPermission(device)) {
                        // Permission not pre-granted; silently request so next attach works.
                        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
                            PendingIntent.FLAG_MUTABLE else 0
                        val pi = PendingIntent.getBroadcast(context, 0,
                            Intent(ACTION_USB_PERMISSION), flags)
                        manager.requestPermission(device, pi)
                        return
                    }
                    reopenDevice(device)
                    notifyListeners("attached", JSObject()
                        .put("vendorId", device.vendorId)
                        .put("productId", device.productId))
                }
                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    closeConnection()
                    notifyListeners("detached", JSObject()
                        .put("vendorId", device.vendorId)
                        .put("productId", device.productId))
                }
            }
        }
    }

    override fun load() {
        usbManager = context.getSystemService(Context.USB_SERVICE) as UsbManager

        val permFilter = IntentFilter(ACTION_USB_PERMISSION)
        val usbFilter = IntentFilter().apply {
            addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
            addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.registerReceiver(permissionReceiver, permFilter, Context.RECEIVER_NOT_EXPORTED)
            context.registerReceiver(attachDetachReceiver, usbFilter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            context.registerReceiver(permissionReceiver, permFilter)
            context.registerReceiver(attachDetachReceiver, usbFilter)
        }
    }

    override fun handleOnDestroy() {
        try { context.unregisterReceiver(permissionReceiver) } catch (_: Exception) {}
        try { context.unregisterReceiver(attachDetachReceiver) } catch (_: Exception) {}
        closeConnection()
    }

    // ── Plugin methods ────────────────────────────────────────────────────────

    @PluginMethod
    fun listDevices(call: PluginCall) {
        val manager = usbManager ?: return call.reject("UsbManager unavailable")
        val arr = JSArray()
        for ((_, device) in manager.deviceList) {
            val obj = JSObject().apply {
                put("vendorId",    device.vendorId)
                put("productId",   device.productId)
                put("deviceName",  device.deviceName)
                put("productName", device.productName ?: "")
                put("manufacturerName", device.manufacturerName ?: "")
            }
            arr.put(obj)
        }
        call.resolve(JSObject().put("devices", arr))
    }

    @PluginMethod
    fun connect(call: PluginCall) {
        val manager = usbManager ?: return call.reject("UsbManager unavailable")
        val vendorId  = call.getInt("vendorId")  ?: return call.reject("vendorId required")
        val productId = call.getInt("productId") ?: return call.reject("productId required")

        val device = manager.deviceList.values.find {
            it.vendorId == vendorId && it.productId == productId
        } ?: return call.reject("Device not found (vid=$vendorId pid=$productId)")

        if (manager.hasPermission(device)) {
            openDevice(call, device)
            return
        }

        // Need to ask the user. Store the call; the receiver will finish it.
        pendingConnectCall = call
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
            PendingIntent.FLAG_MUTABLE else 0
        val pi = PendingIntent.getBroadcast(context, 0,
            Intent(ACTION_USB_PERMISSION), flags)
        manager.requestPermission(device, pi)
    }

    @PluginMethod
    fun print(call: PluginCall) {
        val conn = connection ?: return call.reject("Not connected")
        val ep   = bulkOut    ?: return call.reject("No bulk-out endpoint")
        val b64  = call.getString("bytesBase64") ?: return call.reject("bytesBase64 required")

        val bytes = Base64.decode(b64, Base64.DEFAULT)
        var offset = 0
        while (offset < bytes.size) {
            val end   = minOf(offset + CHUNK_SIZE, bytes.size)
            val chunk = bytes.copyOfRange(offset, end)
            val sent  = conn.bulkTransfer(ep, chunk, chunk.size, TRANSFER_TIMEOUT_MS)
            if (sent < 0) return call.reject("bulkTransfer failed at offset $offset")
            offset += chunk.size
            if (offset < bytes.size) Thread.sleep(CHUNK_DELAY_MS)
        }
        call.resolve()
    }

    @PluginMethod
    fun disconnect(call: PluginCall) {
        targetVendorId = null
        targetProductId = null
        closeConnection()
        call.resolve()
    }

    @PluginMethod
    fun isConnected(call: PluginCall) {
        call.resolve(JSObject().put("connected", connection != null))
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private fun openDevice(call: PluginCall, device: UsbDevice) {
        val manager = usbManager ?: return call.reject("UsbManager unavailable")
        closeConnection()

        val conn = manager.openDevice(device) ?: return call.reject("openDevice failed")

        // Find the first bulk-out endpoint across all interfaces.
        var endpoint: UsbEndpoint? = null
        outer@ for (i in 0 until device.interfaceCount) {
            val iface = device.getInterface(i)
            if (!conn.claimInterface(iface, true)) continue
            for (j in 0 until iface.endpointCount) {
                val ep = iface.getEndpoint(j)
                if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK &&
                    ep.direction == UsbConstants.USB_DIR_OUT) {
                    endpoint = ep
                    break@outer
                }
            }
        }

        if (endpoint == null) {
            conn.close()
            return call.reject("No bulk-out endpoint found on device")
        }

        connection = conn
        bulkOut    = endpoint
        connectedDevice = device
        targetVendorId = device.vendorId
        targetProductId = device.productId
        call.resolve(JSObject()
            .put("vendorId",  device.vendorId)
            .put("productId", device.productId))
    }

    // Silent re-open used by the attach receiver — no PluginCall to resolve.
    private fun reopenDevice(device: UsbDevice) {
        val manager = usbManager ?: return
        closeConnection()
        val conn = manager.openDevice(device) ?: return

        var endpoint: UsbEndpoint? = null
        outer@ for (i in 0 until device.interfaceCount) {
            val iface = device.getInterface(i)
            if (!conn.claimInterface(iface, true)) continue
            for (j in 0 until iface.endpointCount) {
                val ep = iface.getEndpoint(j)
                if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK &&
                    ep.direction == UsbConstants.USB_DIR_OUT) {
                    endpoint = ep
                    break@outer
                }
            }
        }
        if (endpoint == null) { conn.close(); return }

        connection = conn
        bulkOut = endpoint
        connectedDevice = device
    }

    private fun closeConnection() {
        try { connection?.close() } catch (_: Exception) {}
        connection = null
        bulkOut    = null
        connectedDevice = null
    }
}
