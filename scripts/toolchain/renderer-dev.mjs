import { createServer as createHttpServer } from "node:http"
import { randomBytes } from "node:crypto"
import { createServer } from "vite-plus"
import { developmentCssModuleTypes } from "./css-modules.mjs"
import react from "@vitejs/plugin-react"

// Loopback-only development server. The backend owns its ordinary token/authority.
export async function startRendererDevelopment({ root, backendUrl, port = 5173, entry = "/src/client/browser-entry.tsx", plugins = [] }) {
  const backend = new URL(backendUrl)
  if (backend.hostname !== "127.0.0.1") throw new Error("Renderer development requires a loopback backend")
  const nonce = randomBytes(24).toString("base64url")
  const http = createHttpServer()
  const server = await createServer({
    configFile: false, root, publicDir: false,
    css: { modules: developmentCssModuleTypes() },
    resolve: { dedupe: ["react", "react-dom"] },
    html: { cspNonce: nonce },
    server: { middlewareMode: true, hmr: { server: http }, host: "127.0.0.1", port, strictPort: true,
      proxy: { "/wanex/assistant": { target: backend.origin, changeOrigin: true },
        "/assets/diagram": { target: backend.origin, changeOrigin: true },
        "/assets/card-sandbox": { target: backend.origin, changeOrigin: true },
        "/assets/terminal": { target: backend.origin, changeOrigin: true } },
    },
    plugins: [react(), ...plugins, {
      name: "wanex-development-document",
      configureServer(vite) {
        vite.middlewares.use(async (request, response, next) => {
          if (request.method !== "GET" || new URL(request.url, "http://127.0.0.1").pathname !== "/") return next()
          try {
            const original = await fetch(backend)
            if (!original.ok) throw new Error("Development backend document unavailable")
            let html = (await original.text())
              .replace('<link rel="stylesheet" href="/assets/app.css">', "")
              .replace('src="/assets/app.js"', `type="module" src="${entry}"`)
            html = await vite.transformIndexHtml("/", html)
            for (const [name, value] of original.headers) {
              if (!["content-length", "content-encoding", "content-security-policy"].includes(name)) response.setHeader(name, value)
            }
            // Only the development document admits nonce-bearing refresh/style code.
            const policy = original.headers.get("content-security-policy")
            if (!policy) throw new Error("Development backend CSP missing")
            response.setHeader("content-security-policy", policy
              .replace("script-src 'self'", `script-src 'self' 'nonce-${nonce}'`)
              .replace("style-src 'self'", `style-src 'self' 'nonce-${nonce}'`))
            response.end(html)
          } catch (error) { next(error) }
        })
      },
    }],
  })
  http.on("request", server.middlewares)
  try {
    await new Promise((resolve, reject) => {
      http.once("error", reject)
      http.listen(port, "127.0.0.1", () => { http.off("error", reject); resolve() })
    })
    const address = http.address()
    let closing
    return {
      url: `http://127.0.0.1:${address.port}/`,
      close() {
        return closing ??= (async () => {
          await server.close()
          http.closeAllConnections()
          await new Promise((resolve, reject) => http.close(error => error ? reject(error) : resolve()))
        })()
      },
    }
  } catch (error) { await server.close(); http.close(); throw error }
}
