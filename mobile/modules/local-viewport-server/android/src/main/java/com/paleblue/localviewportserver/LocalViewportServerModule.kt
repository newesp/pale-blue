package com.paleblue.localviewportserver

import android.content.res.AssetManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedOutputStream
import java.io.BufferedReader
import java.io.FileNotFoundException
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

class LocalViewportServerModule : Module() {
  private val lock = Any()
  private var serverSocket: ServerSocket? = null
  private var executor: ExecutorService? = null
  private var activeOrigin: String? = null

  override fun definition() = ModuleDefinition {
    Name("LocalViewportServer")

    AsyncFunction("start") { assetSubdir: String ->
      startServer(assetSubdir)
    }

    AsyncFunction("stop") {
      stopServer()
    }

    OnDestroy {
      stopServer()
    }
  }

  private fun startServer(assetSubdir: String): String {
    synchronized(lock) {
      activeOrigin?.let { return it }

      val context = appContext.reactContext
        ?: throw IllegalStateException("React context is not available")
      val assets = context.assets
      val cleanSubdir = assetSubdir.trim().trim('/')
      if (cleanSubdir.isEmpty() || cleanSubdir.contains("..")) {
        throw IllegalArgumentException("Invalid assetSubdir: $assetSubdir")
      }

      val socket = ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
      val pool = Executors.newCachedThreadPool()
      val origin = "http://127.0.0.1:${socket.localPort}"

      serverSocket = socket
      executor = pool
      activeOrigin = origin

      pool.execute { acceptLoop(socket, pool, assets, cleanSubdir) }
      return origin
    }
  }

  private fun stopServer() {
    synchronized(lock) {
      activeOrigin = null
      try {
        serverSocket?.close()
      } catch (_: Throwable) {
        // Ignore close errors during shutdown
      }
      serverSocket = null
      executor?.shutdownNow()
      executor = null
    }
  }

  private fun acceptLoop(
    socket: ServerSocket,
    pool: ExecutorService,
    assets: AssetManager,
    assetSubdir: String
  ) {
    while (!socket.isClosed) {
      try {
        val client = socket.accept()
        pool.execute { handleClient(client, assets, assetSubdir) }
      } catch (_: SocketException) {
        break
      } catch (_: Throwable) {
        if (socket.isClosed) break
      }
    }
  }

  private fun handleClient(client: Socket, assets: AssetManager, assetSubdir: String) {
    client.use { conn ->
      conn.soTimeout = 10_000
      val reader = BufferedReader(InputStreamReader(conn.getInputStream(), StandardCharsets.US_ASCII))
      val requestLine = reader.readLine() ?: return
      // Drain remaining request headers until blank line
      while (true) {
        val header = reader.readLine() ?: break
        if (header.isEmpty()) break
      }

      val parts = requestLine.split(' ')
      if (parts.size < 2) {
        writeStatus(conn, 400, "Bad Request")
        return
      }

      val method = parts[0].uppercase(Locale.US)
      if (method != "GET" && method != "HEAD") {
        writeStatus(conn, 405, "Method Not Allowed")
        return
      }

      val rawTarget = parts[1].substringBefore('?').substringBefore('#')
      val decodedPath = try {
        URLDecoder.decode(rawTarget, StandardCharsets.UTF_8.name())
      } catch (_: Throwable) {
        writeStatus(conn, 400, "Bad Request")
        return
      }

      val relPath = sanitizeRelativePath(decodedPath)
      if (relPath == null) {
        writeStatus(conn, 403, "Forbidden")
        return
      }

      val assetPath = "$assetSubdir/$relPath"
      val bytes = try {
        assets.open(assetPath).use { it.readBytes() }
      } catch (_: FileNotFoundException) {
        writeStatus(conn, 404, "Not Found")
        return
      } catch (_: Throwable) {
        writeStatus(conn, 500, "Internal Server Error")
        return
      }

      val mimeType = resolveMimeType(relPath)
      val out = BufferedOutputStream(conn.getOutputStream())
      val headerText = buildString {
        append("HTTP/1.1 200 OK\r\n")
        append("Content-Type: ").append(mimeType).append("\r\n")
        append("Content-Length: ").append(bytes.size).append("\r\n")
        append("Cache-Control: no-cache\r\n")
        append("Connection: close\r\n")
        append("\r\n")
      }
      out.write(headerText.toByteArray(StandardCharsets.US_ASCII))
      if (method == "GET") {
        out.write(bytes)
      }
      out.flush()
    }
  }

  private fun writeStatus(conn: Socket, code: Int, reason: String) {
    val body = "$code $reason".toByteArray(StandardCharsets.US_ASCII)
    val out = BufferedOutputStream(conn.getOutputStream())
    val headerText = buildString {
      append("HTTP/1.1 ").append(code).append(' ').append(reason).append("\r\n")
      append("Content-Type: text/plain; charset=utf-8\r\n")
      append("Content-Length: ").append(body.size).append("\r\n")
      append("Connection: close\r\n")
      append("\r\n")
    }
    out.write(headerText.toByteArray(StandardCharsets.US_ASCII))
    out.write(body)
    out.flush()
  }

  private fun sanitizeRelativePath(path: String): String? {
    val trimmed = path.trimStart('/')
    val candidate = if (trimmed.isEmpty()) "viewport.html" else trimmed
    val segments = candidate.split('/')
    for (segment in segments) {
      if (segment.isEmpty() || segment == "." || segment == ".." || segment.contains('\\')) {
        return null
      }
    }
    return candidate
  }

  private fun resolveMimeType(relPath: String): String {
    val lower = relPath.lowercase(Locale.US)
    return when {
      lower.endsWith(".html") -> "text/html; charset=utf-8"
      lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript; charset=utf-8"
      lower.endsWith(".css") -> "text/css; charset=utf-8"
      lower.endsWith(".webp") -> "image/webp"
      lower.endsWith(".png") -> "image/png"
      lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
      lower.endsWith(".svg") -> "image/svg+xml"
      lower.endsWith(".json") -> "application/json; charset=utf-8"
      lower.endsWith(".txt") -> "text/plain; charset=utf-8"
      else -> "application/octet-stream"
    }
  }
}
