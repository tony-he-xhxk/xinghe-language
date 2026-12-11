// 星河语言：模块路径解析与文件读取
import fs from 'node:fs';
import path from 'node:path';

export function resolveModulePath(spec, importerFile, stdlibDir) {
  if (typeof spec !== 'string' || spec.trim() === '') {
    throw new Error('模块路径不能为空字符串。');
  }
  const normalized = spec.replace(/\\/g, '/');
  const candidates = [];
  if (path.isAbsolute(spec)) {
    candidates.push(spec);
  } else if (normalized.startsWith('./') || normalized.startsWith('../')) {
    candidates.push(path.resolve(path.dirname(importerFile), spec));
  } else {
    candidates.push(path.resolve(path.dirname(importerFile), spec));
    if (stdlibDir) candidates.push(path.resolve(stdlibDir, spec));
  }

  const tried = [];
  for (const candidate of candidates) {
    const withExtension = /\.xh$/i.test(candidate) ? candidate : candidate + '.xh';
    const resolved = path.resolve(withExtension);
    if (tried.includes(resolved)) continue;
    tried.push(resolved);
    try {
      const info = fs.statSync(resolved);
      if (info.isFile()) return resolved;
    } catch {
      // 继续尝试下一个候选路径
    }
  }

  const list = tried.map((item) => `  - ${item}`).join('\n');
  throw new Error(
    `找不到模块「${spec}」。已尝试以下位置：\n${list}\n请检查路径、文件扩展名与标准库目录。`
  );
}

export function readModuleSource(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new Error(`无法读取模块文件「${filePath}」：${error.message}`);
  }
}

export function readUserFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new Error(`无法读取源文件「${filePath}」：${error.message}`);
  }
}

export function tryReadSource(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}
