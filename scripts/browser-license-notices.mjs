import { readFile, readdir } from "node:fs/promises"
import { dirname, join, resolve, sep } from "node:path"

// Build-time only: embed the published notices of packages actually in this asset.
export async function browserLicenseNotices(metafile, workingDirectory) {
  const directories = new Set()
  for (const input of Object.keys(metafile.inputs)) {
    const absolute = resolve(workingDirectory, input)
    if (!absolute.includes(`${sep}node_modules${sep}`)) continue
    let directory = dirname(absolute)
    while (directory !== dirname(directory)) {
      if (directories.has(directory)) break
      const manifest = await readFile(join(directory, "package.json"), "utf8").catch(() => undefined)
      if (manifest !== undefined && JSON.parse(manifest).name !== undefined) { directories.add(directory); break }
      directory = dirname(directory)
    }
  }
  const notices = await Promise.all([...directories].map(async directory => {
    const manifest = JSON.parse(await readFile(join(directory, "package.json"), "utf8"))
    const files = (await readdir(directory, { withFileTypes: true }))
      .filter(entry => entry.isFile() && /^(?:licen[cs]e|copying|notice)(?:$|[.\-_])/i.test(entry.name))
      .map(entry => entry.name).sort()
    const texts = await Promise.all(files.map(file => readFile(join(directory, file), "utf8")))
    return `${manifest.name}@${manifest.version} (${manifest.license ?? "see package notices"})\n${texts.join("\n")}`
  }))
  if (notices.length === 0) return ""
  return `/*! Bundled third-party package notices\n${notices.sort().join("\n\n").replaceAll("*/", "* /")}\n*/\n`
}
