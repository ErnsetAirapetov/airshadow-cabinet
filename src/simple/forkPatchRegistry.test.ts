// ⚠️ ЛОКАЛЬНЫЙ ФАЙЛ ФОРКА (задача #78) — в апстриме его нет.
//
// Сторож реестра локальных патчей. Реестр в `docs/architecture/two-modes.md`
// существует ровно для одного: подсказать человеку, разрешающему конфликт при
// синке, что в апстримном файле наше. Неполная запись хуже отсутствующей: при
// пустой записи идут смотреть дифф, а при неполной берут остальное из апстрима,
// и неописанный патч уезжает молча, при зелёной сборке. В #78 так разъехались
// `AppShell.tsx` и `globals.css`.
//
// Что делает сверка:
//   • список расхождений берётся фактом — `git diff <апстримная точка>...HEAD`
//     в этом клоне, а не из захардкоженного перечня, иначе сторож повторил бы
//     судьбу реестра;
//   • точка закреплена именем и SHA. Нет тега, указал не туда, git упал или
//     diff пуст — сторож красный, а не «нечего проверять, зелёный»;
//   • переформатирование ложной красноты не даёт: расхождение, после прогона
//     через ШТАТНЫЙ форматтер проекта (biome, его конфиг, его версия из
//     devDependencies) дающий байт-в-байт тот же текст, патчем не считается.
//     Это единственная разрешённая нормализация, и она безопасная: biome
//     сохраняет комментарии, строки и структуру, поэтому правку, спрятанную в
//     «переформатированном» файле, он не отмывает (в фикстуре — отдельный
//     тест); если форматтер неприменим или упал, расхождение считается
//     содержательным (fail-closed);
//   • обратная сторона: строка реестра, которой ничего не соответствует, тоже
//     красная — мёртвая запись вводит в заблуждение не хуже отсутствующей, а
//     вернувшийся после синка удалённый файл ловится отдельной проверкой.
//
// Чего сторож НЕ видит, и это записано в каноне, а не подразумевается покрытым:
//   • содержательную сторону патча: сверяется СПИСОК файлов, а не текст правок
//     — «что наше и почему» по-прежнему читает человек;
//   • полноту содержимого зарегистрированного файла: путь в реестре ≠ перечень
//     наших правил внутри файла, поэтому «сколько у нас правил в globals.css»
//     здесь не проверяемый факт и в каноне не утверждается;
//   • файлы, которых нет ни в апстримной точке, ни в HEAD, и расхождения,
//     приехавшие самим апстримом: точка отсчёта закреплена, и после синка её
//     надо передвинуть тем же коммитом, что и реестр;
//   • незакоммиченную рабочую копию: расхождения берутся из HEAD, текст
//     реестра — из рабочего дерева, иначе правку реестра нельзя было бы
//     проверить до коммита.
//
// Вся работа с git идёт с СОБСТВЕННЫМ окружением (sanitizeGitEnv): из процесса
// переносятся только путь, локаль и временные каталоги. Ни одна GIT_* не
// наследуется — GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE / GIT_OBJECT_DIRECTORY
// перенаправили бы репозиторий и индекс в чужое дерево, а мутационная фикстура
// пишет (git add, git commit). Чтение сверяет корень дерева (включая linked
// worktree); запись дополнительно требует свой каталог .git и свой индекс.
// Секреты процесса детям (git, biome) не передаются.
//
// Зависимость от `.git` есть только у этого теста. Сборка (`npm run build`,
// `npm run build:docker`) к git не обращается, а `.dockerignore` вырезает из
// контекста и `.git`, и `*.test.ts(x)`, и `docs/` — в docker-образе этого теста
// нет вовсе. Ручная сверка на источнике без истории — раздел «Сторож реестра: что он
// проверяет и чего не видит» в каноне.

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

/** Канон с реестром — единственный источник машиночитаемого перечня. */
const CANON_PATH = 'docs/architecture/two-modes.md';
/** Заголовок раздела-реестра; ниже него ищутся блок и поясняющая проза. */
const REGISTRY_HEADING = '## Что остаётся нашим в апстримных файлах';
/** Имя fences-блока с перечнем расхождений. */
const REGISTRY_FENCE = 'fork-divergence';

/**
 * Апстримная точка отсчёта. Двигается ОДНИМ коммитом вместе с синком: имя тега
 * и его SHA должны сойтись, иначе сторож либо слепнет, либо врёт.
 */
const UPSTREAM_POINT = {
  ref: 'v1.83.0',
  commit: '9e42f02ce562636a18cb18ab093ba6d9af219287',
} as const;

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

type Status = 'M' | 'D' | 'A';
type Change = { status: Status; path: string };

type Registry = {
  /** Точные пути изменённых апстримных файлов (после раскрытия `{a,b}`). */
  m: string[];
  /** Точные пути и маски каталогов удалённых апстримных файлов. */
  d: string[];
  /** Точные пути и маски каталогов файлов, добавленных форком. */
  a: string[];
  /** Сырые токены блока: по ним сверяется, что строка объяснена прозой. */
  tokens: string[];
};

type CompareResult = {
  /** Реально расходятся, в реестре не значатся. */
  unregistered: Change[];
  /** Изменены, но только оформлением — патчем не считается. */
  formattingOnly: string[];
  /** Строки реестра, которым в diff ничего не соответствует. */
  stale: string[];
  /** Пути под D-масками, которые снова есть в HEAD: апстрим вернул своё. */
  resurrected: string[];
  /** Служебная сводка — попадает в текст отказа и в лог прогона. */
  counts: { changes: number; m: number; d: number; a: number };
};

/** Разбор не состоялся: это отказ, а не «нечего проверять». */
class RegistryParseError extends Error {}

/**
 * Что разрешено передать git-у. Из окружения процесса берутся ТОЛЬКО путь,
 * локаль и каталоги временных файлов (плюс Windows-обвязка): без них git не
 * запустится. `GIT_EXEC_PATH` тоже не наследуется — правило «ни одной GIT_*»
 * должно быть простым и проверяемым; если git лежит на PATH, он найдёт свои
 * internals сам, а если нет — тест упадёт громко, а не сверит не то дерево.
 */
const INHERITED_ENV_KEYS = [
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'COMSPEC',
  'HOME',
  'USERPROFILE',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TMPDIR',
  'TEMP',
  'TMP',
] as const;

/**
 * Санитизация окружения git-вызовов.
 *
 * Наследовать `process.env` нельзя: `GIT_DIR`, `GIT_COMMON_DIR`,
 * `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_INDEX_FILE`
 * и `GIT_WORK_TREE` перенаправляют репозиторий и индекс в ЛЮБОЕ дерево — для
 * фикстуры, которая пишет (`git add`, `git commit`), это чужая рабочая копия.
 * `GIT_NAMESPACE` и `GIT_PREFIX` меняют разрешение путей, `GIT_CONFIG_*` —
 * правила чтения, `GIT_SSH_COMMAND`/`GIT_PROXY_COMMAND` — что вообще исполнится.
 * Плюс секретов в окружении хватает, и детям они не положены (office-process).
 *
 * Чистая функция: входной объект не трогает, результат с ним не связан.
 */
function sanitizeGitEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of INHERITED_ENV_KEYS) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  // Конфиг — только репозиторный: глобальный может принести aliases,
  // core.excludesFile и core.hooksPath, системный — тем более.
  env.GIT_CONFIG_GLOBAL = '/dev/null';
  env.GIT_CONFIG_SYSTEM = '/dev/null';
  // Никаких интерактивных запросов (credential, editor) из не-терминала.
  env.GIT_TERMINAL_PROMPT = '0';
  return env;
}

/** Окружение читающих git-вызовов (и реального клона, и фикстуры). */
function gitEnv(): NodeJS.ProcessEnv {
  return sanitizeGitEnv(process.env);
}

/**
 * Окружение записей фикстуры: то же изолированное, плюс identity — иначе
 * `git commit` без глобального конфига упадёт на отсутствующем авторе.
 * Профиль фикстуры не покидает её каталог.
 */
function fixtureGitEnv(): NodeJS.ProcessEnv {
  return {
    ...gitEnv(),
    GIT_AUTHOR_NAME: 'fork-registry-fixture',
    GIT_AUTHOR_EMAIL: 'fixture@invalid.invalid',
    GIT_COMMITTER_NAME: 'fork-registry-fixture',
    GIT_COMMITTER_EMAIL: 'fixture@invalid.invalid',
  };
}

function runGit(cwd: string, args: string[], env: NodeJS.ProcessEnv = gitEnv()): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env,
  });
}

/** Проверка корня для чтения: у linked worktree Git-dir штатно вне дерева. */
function assertOwnedTree(cwd: string, env: NodeJS.ProcessEnv = gitEnv()): string {
  let actual: string;
  let expected: string;
  try {
    actual = realpathSync(runGit(cwd, ['rev-parse', '--show-toplevel'], env).replace(/\n$/, ''));
    expected = realpathSync(cwd);
  } catch (error) {
    throw new RegistryParseError(
      `git не отчитался о рабочем дереве для ${cwd}: ${firstLine(error)} — ` +
        'сверка реестра невозможна, а не «нечего проверять».',
    );
  }
  if (actual !== expected) {
    throw new RegistryParseError(
      `git назвал рабочим деревом ${actual}, ожидалось ${cwd}: окружение или ` +
        'ссылка уводит сверку (и любую запись) в чужое дерево.',
    );
  }
  return expected;
}

/** Проверка перед записью: только локальный .git, без gitfile и ссылок. */
function assertWritableFixture(cwd: string, env: NodeJS.ProcessEnv): void {
  const root = assertOwnedTree(cwd, env);
  const localGitDir = join(root, '.git');
  try {
    const gitPath = (...args: string[]) => {
      const path = runGit(cwd, ['rev-parse', '--path-format=absolute', ...args], env).replace(
        /\n$/,
        '',
      );
      if (!isAbsolute(path)) throw new RegistryParseError(`git не вернул абсолютный путь: ${args}`);
      return process.platform === 'win32' ? path.replace(/\//g, '\\') : path;
    };
    if (
      !lstatSync(localGitDir).isDirectory() ||
      realpathSync(gitPath('--absolute-git-dir')) !== localGitDir ||
      realpathSync(gitPath('--git-common-dir')) !== localGitDir
    ) {
      throw new RegistryParseError(`для записи нужен собственный каталог ${localGitDir}`);
    }
    const localIndex = join(localGitDir, 'index');
    const index = lstatSync(localIndex, { throwIfNoEntry: false });
    // До первого add индекса ещё нет. Ссылка (даже битая) не считается отсутствием.
    if (gitPath('--git-path', 'index') !== localIndex || (index && !index.isFile())) {
      throw new RegistryParseError(`для записи нужен собственный индекс ${localIndex}`);
    }
  } catch (error) {
    throw new RegistryParseError(
      `не подтверждена принадлежность Git-фикстуры ${cwd}: ${firstLine(error)}`,
    );
  }
}

function writeFixtureGit(cwd: string, args: string[], env: NodeJS.ProcessEnv): string {
  assertWritableFixture(cwd, env);
  return runGit(cwd, args, env);
}

/**
 * Апстримная точка: существует, разрешается в коммит и указывает ровно на
 * закреплённый SHA. Любой из трёх отказов — красный: молча «нечего сравнивать»
 * здесь означает «сторож уснул».
 *
 * Разрешается ЯВНО `refs/tags/<ref>`: голое имя git ищет по всему дереву
 * ссылок, и `refs/<имя>` или `$GIT_DIR/<имя>` стоят ВЫШЕ `refs/tags/<имя>` в
 * порядке разрешения — одноимённая ссылка подменила бы точку отсчёта.
 */
function resolveUpstreamCommit(cwd: string, point: { ref: string; commit: string }): string {
  const tagRef = point.ref.startsWith('refs/') ? point.ref : `refs/tags/${point.ref}`;
  let out: string;
  try {
    out = runGit(cwd, ['rev-parse', '--verify', '--quiet', `${tagRef}^{commit}`]).trim();
  } catch (error) {
    throw new RegistryParseError(
      `апстримная точка «${tagRef}» не найдена в этом клоне (${firstLine(error)}). ` +
        'Сверять расхождение не с чем; сторожу нужен полный клон с историей: ' +
        'клонирование без --depth, тег на месте, git доступен.',
    );
  }
  if (!out) {
    throw new RegistryParseError(
      `апстримная точка «${point.ref}» не найдена в этом клоне — сверять не с чем. ` +
        'Достань тег (git fetch --tags) или, если синк уехал вперёд, обнови ' +
        'UPSTREAM_POINT в этом тесте тем же коммитом, что и реестр в каноне.',
    );
  }
  if (out !== point.commit) {
    throw new RegistryParseError(
      `тег «${point.ref}» указывает на ${out}, а в тесте закреплён ${point.commit}. ` +
        'Либо тег двинули, либо точка уехала: реши, какой коммит апстрима считается ' +
        'базой форка, и обнови UPSTREAM_POINT вместе с текстом реестра.',
    );
  }
  return out;
}

function firstLine(error: unknown): string {
  return (error as Error).message.split('\n')[0];
}

/** Фактическое расхождение форка с апстримной точкой — из git, не из памяти. */
function collectChanges(cwd: string, commit: string): Change[] {
  let raw: string;
  try {
    raw = runGit(cwd, ['diff', '--no-renames', '--name-status', '-z', `${commit}...HEAD`]);
  } catch (error) {
    throw new RegistryParseError(`git diff ${commit}...HEAD не удалось: ${firstLine(error)}`);
  }
  const tokens = raw.split('\0').filter((token) => token.length > 0);
  if (tokens.length % 2 !== 0) {
    throw new RegistryParseError(
      `разбор git diff --name-status -z не сошёлся: ${tokens.length} полей, ` +
        'ожидались пары «статус, путь».',
    );
  }
  const changes: Change[] = [];
  for (let index = 0; index < tokens.length; index += 2) {
    const status = tokens[index].trim();
    const path = tokens[index + 1];
    if (status !== 'M' && status !== 'D' && status !== 'A') {
      throw new RegistryParseError(
        `неизвестный статус расхождения «${status}» у ${path}: сторож умеет M, D и A; ` +
          'renamed-записи обязан отсекать --no-renames.',
      );
    }
    changes.push({ status: status as Status, path });
  }
  if (changes.length === 0) {
    throw new RegistryParseError(
      `пустой разбор: HEAD совпадает с апстримной точкой ${commit}. Так бывает, ` +
        'когда точка указана свежее истории или когда проверяется сам апстрим. ' +
        '«Сверить нечего» — это отказ, а не зелёный тест.',
    );
  }
  return changes;
}

function treePaths(cwd: string, rev: string): Set<string> {
  const raw = runGit(cwd, ['ls-tree', '-r', '--name-only', '-z', rev]);
  return new Set(
    raw
      .split('\0')
      .map((path) => path.trim())
      .filter((path) => path.length > 0),
  );
}

/**
 * Раскрытие `{a,b}` — одна группа, без вложений. Нужно ровно ради четырёх
 * локалей, четырёх harness-файлов и трёх наших файлов в апстримном
 * каталоге `src/store/`, где причина расхождения у элементов одна: такая
 * группировка однозначна, маски шире — нет.
 */
function expandToken(token: string): string[] {
  const match = /^([^{}]*)\{([^{}]+)\}([^{}]*)$/.exec(token);
  if (!match) return [token];
  const [, prefix = '', body = '', suffix = ''] = match;
  const parts = body.split(',');
  if (parts.some((part) => part.trim() === '')) {
    throw new RegistryParseError(`пустой элемент в группе «${token}»`);
  }
  return parts.map((part) => `${prefix}${part}${suffix}`);
}

/**
 * Разбор машиночитаемого блока реестра. Строгий: неизвестный статус, лишние
 * поля, неверная форма маски, отсутствующий или пустой блок — отказ, а не
 * пропущенная строка. Пропущенная строка и есть тот нулевой патруль, из-за
 * которого сторож стал бы декорацией.
 */
function parseRegistry(docText: string): Registry {
  const atStart = docText.startsWith(`${REGISTRY_HEADING}\n`);
  const headingAt = atStart ? 0 : docText.indexOf(`\n${REGISTRY_HEADING}\n`);
  if (headingAt === -1) {
    throw new RegistryParseError(`в ${CANON_PATH} нет раздела «${REGISTRY_HEADING}»`);
  }
  const bodyStart = headingAt + (atStart ? 0 : 1) + REGISTRY_HEADING.length + 1;
  const nextH2 = docText.indexOf('\n## ', bodyStart);
  const section = docText.slice(bodyStart, nextH2 === -1 ? docText.length : nextH2);

  const fenceOpen = `\`\`\`${REGISTRY_FENCE}`;
  const from = section.indexOf(fenceOpen);
  if (from === -1) {
    throw new RegistryParseError(
      `в разделе «${REGISTRY_HEADING}» нет блока \`${REGISTRY_FENCE}\` — сверять не с чем.`,
    );
  }
  if (section.indexOf(fenceOpen, from + 1) !== -1) {
    throw new RegistryParseError(
      `в разделе «${REGISTRY_HEADING}» больше одного блока ${REGISTRY_FENCE}: ` +
        'два источника истины разъедутся молча.',
    );
  }
  const linesStart = section.indexOf('\n', from) + 1;
  const close = section.indexOf('\n```', linesStart);
  if (close === -1) {
    throw new RegistryParseError(`блок ${REGISTRY_FENCE} в ${CANON_PATH} не закрыт`);
  }
  const lines = section.slice(linesStart, close).split('\n');

  const registry: Registry = { m: [], d: [], a: [], tokens: [] };
  const seen = new Set<string>();
  let entries = 0;

  for (const rawLine of lines) {
    const line = rawLine.split('#')[0].trim();
    if (line === '') continue;
    const fields = line.split(/\s+/);
    if (fields.length !== 2) {
      throw new RegistryParseError(
        `строка реестра «${line}»: ожидалось «<статус> <путь>», получено ${fields.length} пол(ей)`,
      );
    }
    const [status, token] = fields as [Status, string];
    if (status !== 'M' && status !== 'D' && status !== 'A') {
      throw new RegistryParseError(`строка реестра «${line}»: неизвестный статус «${status}»`);
    }
    const key = `${status} ${token}`;
    if (seen.has(key)) throw new RegistryParseError(`строка реестра «${key}» дублируется`);
    seen.add(key);

    if (token.includes('{') && (token.endsWith('/') || token.endsWith('/**'))) {
      throw new RegistryParseError(`маска «${token}»: группа и маска несовместимы`);
    }
    const paths = expandToken(token);
    for (const path of paths) {
      if (status === 'M') {
        if (token.includes('**') || token.endsWith('/')) {
          throw new RegistryParseError(
            `строка «${key}»: изменённый апстримный файл регистрируется точным путём, ` +
              'маска спрячет следующее расхождение.',
          );
        }
        registry.m.push(path);
      } else if (status === 'D') {
        if (token.includes('**')) {
          throw new RegistryParseError(
            `строка «${key}»: удалённый файл — точный путь или «каталог/»`,
          );
        }
        registry.d.push(path);
      } else if (token.includes('**') && !token.endsWith('/**')) {
        throw new RegistryParseError(
          `строка «${key}»: маска добавленных файлов записывается как «каталог/**»`,
        );
      } else {
        registry.a.push(path);
      }
    }
    registry.tokens.push(token);
    entries += 1;
  }

  // «Разбор удался»: каждая непустая, не закомментированная строка обязана
  // была стать записью, и записей должно быть больше нуля.
  const nonEmpty = lines.filter((line) => line.split('#')[0].trim() !== '').length;
  if (nonEmpty !== entries) {
    throw new RegistryParseError(
      `разбор блока ${REGISTRY_FENCE} проглотил строки: непустых ${nonEmpty}, ` +
        `записей ${entries} — сторож обязан краснеть на разборе, а не молчать.`,
    );
  }
  if (entries === 0) {
    throw new RegistryParseError(`блок ${REGISTRY_FENCE} пуст — перечня расхождений нет`);
  }
  // Проза раздела — ВСЁ, кроме самого machine-блока: путь, упомянутый только
  // в блоке, объяснения «что наше и почему» не имеет.
  const prose = section.slice(0, from) + section.slice(close);
  for (const token of registry.tokens) {
    if (!prose.includes(token)) {
      throw new RegistryParseError(
        `путь «${token}» есть в machine-блоке, но не упоминается в тексте раздела — ` +
          'у расхождения нет объяснения «что наше и почему».',
      );
    }
  }
  return registry;
}

/** Точная маска каталога для D (`каталог/`) либо её отсутствие. */
function dirMask(token: string): string | null {
  return token.endsWith('/') && !token.includes('**') ? token : null;
}

/** Префиксная маска для A (`каталог/**`). */
function addMask(token: string): string | null {
  return token.endsWith('/**') ? token.slice(0, -'/**'.length) : null;
}

const FORMATTABLE = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.jsonc',
  '.css',
]);

function extensionOf(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot);
}

/** Точка входа biome из установленных зависимостей этого клона. */
const BIOME_ENTRY = join(REPO_ROOT, 'node_modules', '@biomejs', 'biome', 'bin', 'biome');

/**
 * Каноническая форма файла глазами ШТАТНОГО форматтера проекта. `null` —
 * форматтер неприменим или упал; тогда расхождение считается содержательным
 * (fail-closed: молча простить правку хуже, чем потребовать объяснения).
 */
function formatCanonical(cwd: string, path: string, content: string): string | null {
  if (!FORMATTABLE.has(extensionOf(path)) || !existsSync(BIOME_ENTRY)) return null;
  try {
    // Конфиг biome берётся из cwd — он ищет его вверх по дереву: в клоне
    // форка это проектная biome.json, в изолированной фикстуре — дефолты.
    // Окружение — минимальное: форматтеру не нужны ни GIT_*, ни секреты процесса.
    return execFileSync(process.execPath, [BIOME_ENTRY, 'format', `--stdin-file-path=${path}`], {
      cwd,
      encoding: 'utf8',
      input: content,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: sanitizeGitEnv(process.env),
    });
  } catch {
    return null;
  }
}

/** Изменился ли файл КРОМЕ оформления. */
function isContentDivergence(cwd: string, commit: string, path: string): 'content' | 'formatting' {
  const upstream = runGit(cwd, ['show', `${commit}:${path}`]);
  const fork = runGit(cwd, ['show', `HEAD:${path}`]);
  // Побайтово одинаковые файлы git бы не назвал изменёнными; если так —
  // разбирайся руками, а не прощавай.
  if (upstream === fork) return 'content';
  const a = formatCanonical(cwd, path, upstream);
  const b = formatCanonical(cwd, path, fork);
  if (a === null || b === null) return 'content';
  return a === b ? 'formatting' : 'content';
}

function compare(
  cwd: string,
  commit: string,
  changes: Change[],
  registry: Registry,
): CompareResult {
  const result: CompareResult = {
    unregistered: [],
    formattingOnly: [],
    stale: [],
    resurrected: [],
    counts: {
      changes: changes.length,
      m: registry.m.length,
      d: registry.d.length,
      a: registry.a.length,
    },
  };

  const mExact = new Set(registry.m.filter((path) => !dirMask(path) && !addMask(path)));
  const dExact = new Set(registry.d.filter((path) => !dirMask(path)));
  const dMasks = registry.d.filter((path) => dirMask(path));
  const aExact = new Set(registry.a.filter((path) => !addMask(path)));
  const aMasks = registry.a.filter((path) => addMask(path)).map((path) => addMask(path) as string);

  const matchedM = new Set<string>();
  const matchedD = new Set<string>();
  const matchedDMask = new Set<string>();
  const matchedA = new Set<string>();
  const matchedAMask = new Set<string>();

  for (const change of changes) {
    if (change.status === 'M') {
      if (mExact.has(change.path)) {
        matchedM.add(change.path);
      } else if (isContentDivergence(cwd, commit, change.path) === 'formatting') {
        result.formattingOnly.push(change.path);
      } else {
        result.unregistered.push(change);
      }
      continue;
    }
    if (change.status === 'D') {
      if (dExact.has(change.path)) {
        matchedD.add(change.path);
        continue;
      }
      const mask = dMasks.find((prefix) => change.path.startsWith(prefix));
      if (mask) matchedDMask.add(mask);
      else result.unregistered.push(change);
      continue;
    }
    if (aExact.has(change.path)) {
      matchedA.add(change.path);
      continue;
    }
    const mask = aMasks.find((prefix) => change.path.startsWith(`${prefix}/`));
    if (mask) matchedAMask.add(mask);
    else result.unregistered.push(change);
  }

  // Удалённое апстримное дерево обязано оставаться удалённым: при синке
  // workflow может вернуться тихим добавлением, без конфликта и без diff.
  const headTree = treePaths(cwd, 'HEAD');
  for (const mask of dMasks) {
    for (const path of headTree) {
      if (path.startsWith(mask)) result.resurrected.push(path);
    }
  }
  for (const path of dExact) {
    if (headTree.has(path)) result.resurrected.push(path);
  }

  for (const path of mExact) if (!matchedM.has(path)) result.stale.push(`M ${path}`);
  for (const path of dExact)
    if (!matchedD.has(path) && !headTree.has(path)) result.stale.push(`D ${path}`);
  for (const mask of dMasks) if (!matchedDMask.has(mask)) result.stale.push(`D ${mask}`);
  for (const path of aExact) if (!matchedA.has(path)) result.stale.push(`A ${path}`);
  for (const mask of aMasks) if (!matchedAMask.has(mask)) result.stale.push(`A ${mask}`);

  return result;
}

function checkForkDivergence(cwd: string, point: { ref: string; commit: string }): CompareResult {
  // Сверяем HEAD именно этого рабочего дерева; индекс для чтения не нужен.
  assertOwnedTree(cwd);
  const commit = resolveUpstreamCommit(cwd, point);
  const changes = collectChanges(cwd, commit);
  const registry = parseRegistry(readFileSync(join(cwd, CANON_PATH), 'utf8'));
  return compare(cwd, commit, changes, registry);
}

function formatReport(
  report: CompareResult,
  point: { ref: string; commit: string } = UPSTREAM_POINT,
): string {
  const lines: string[] = [
    `апстримная точка ${point.ref} (${point.commit.slice(0, 8)}), ` +
      `расхождений в diff: ${report.counts.changes}, ` +
      `строк реестра: M ${report.counts.m} · D ${report.counts.d} · A ${report.counts.a}`,
  ];
  if (report.unregistered.length > 0) {
    lines.push(
      'не зарегистрировано расхождений:',
      ...report.unregistered.map((change) => `  ${change.status} ${change.path}`),
    );
  }
  if (report.stale.length > 0) {
    lines.push('мёртвые строки реестра:', ...report.stale.map((row) => `  ${row}`));
  }
  if (report.resurrected.length > 0) {
    lines.push('вернулись удалённые апстримные файлы:', ...report.resurrected.map((p) => `  ${p}`));
  }
  if (report.formattingOnly.length > 0) {
    lines.push(
      'расхождение только в оформлении — патчем не считается, но канон ' +
        'запрещает переформатировать апстрим «по дороге», снеси его:',
      ...report.formattingOnly.map((path) => `  ${path}`),
    );
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Мутации: изолированный локальный git-репозиторий, чтобы доказать сторож
// красным, не трогая ни рабочее дерево, ни историю форка.
// ---------------------------------------------------------------------------

const tempDirs: string[] = [];

function makeFixture(options: {
  registry: string;
  upstreamFiles: Record<string, string>;
  fork: (dir: string) => void;
}): { dir: string; point: { ref: string; commit: string } } {
  const dir = mkdtempSync(join(tmpdir(), 'airshadow-fork-registry-'));
  tempDirs.push(dir);
  // Окружение фикстуры НЕ наследует process.env: см. sanitizeGitEnv. Иначе
  // GIT_DIR/GIT_INDEX_FILE/GIT_WORK_TREE из окружения унесли бы индекс и
  // объекты в чужое дерево — а фикстура пишет.
  const env = fixtureGitEnv();
  const git = (args: string[]) => runGit(dir, args, env);
  const gitWrite = (args: string[]) => writeFixtureGit(dir, args, env);

  git(['init', '-q', '-b', 'main']);
  for (const [path, content] of Object.entries(options.upstreamFiles)) {
    write(dir, path, content);
  }
  write(dir, CANON_PATH, options.registry);
  gitWrite(['add', '-A']);
  gitWrite(['commit', '-q', '-m', 'upstream point']);
  const commit = git(['rev-parse', 'HEAD']).trim();
  gitWrite(['tag', 'v0.0.1-fixture']);

  options.fork(dir);
  gitWrite(['add', '-A']);
  // `--quiet` даёт ненулевой выход, когда в индексе есть изменения: иначе
  // фикстура «пустого diff» падала бы на git commit, а не на стороже.
  let staged = true;
  try {
    runGit(dir, ['diff', '--cached', '--quiet'], env);
    staged = false;
  } catch {
    staged = true;
  }
  if (staged) gitWrite(['commit', '-q', '-m', 'fork changes']);

  return { dir, point: { ref: 'v0.0.1-fixture', commit } };
}

function write(dir: string, path: string, content: string): void {
  const full = join(dir, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function removeFile(dir: string, path: string): void {
  rmSync(join(dir, path), { force: true });
}

/** Заготовка апстримной точки: три апстримных файла, workflow и канон. */
const FIXTURE_UPSTREAM = {
  'src/pages/Registered.tsx':
    'export const a = 1;\nexport function f(x: number) {\n  return x + 1;\n}\n',
  'src/pages/Unregistered.tsx': 'export const b = 2;\n',
  'src/pages/Formatted.tsx':
    'export const c = 3;\nexport function g(x: number) {\n  return x + 1;\n}\n',
  'src/pages/Doomed.tsx': 'export const d = 4;\n',
  '.github/workflows/ci.yml': 'name: ci\n',
};

const FIXTURE_REGISTRY = `# Канон фикстуры

## Что остаётся нашим в апстримных файлах

| Файл | Что наше |
|---|---|
| \`src/pages/Registered.tsx\` | правка |
| \`src/pages/Doomed.tsx\` | удаление |
| \`.github/workflows/\` | CI удалён |
| \`src/simple/**\` | наш слой |

\`\`\`fork-divergence
M src/pages/Registered.tsx
D src/pages/Doomed.tsx
D .github/workflows/
A src/simple/**
\`\`\`

## Дальше по документу
`;

/** Полностью оформленный форк: база для мутаций, где краснота нужна. */
function cleanFork(fix: string): void {
  write(fix, 'src/pages/Registered.tsx', 'export const a = 42;\n');
  write(fix, 'src/simple/Own.tsx', 'export const own = 1;\n');
  removeFile(fix, 'src/pages/Doomed.tsx');
  removeFile(fix, '.github/workflows/ci.yml');
}

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  tempDirs.length = 0;
});

describe('реестр локальных патчей форка (#78)', () => {
  it('фактическое расхождение с апстримной точкой совпадает с реестром', () => {
    const report = checkForkDivergence(REPO_ROOT, UPSTREAM_POINT);
    // Строка в лог прогона: точка, число расхождений и размер реестра — чтобы
    // зелёный тест был зелёным С НАЗВАННОЙ РЕВИЗИЕЙ, а не «что-то сверилось».
    console.info(`[fork-patch-registry] ${formatReport(report).split('\n')[0]}`);
    expect(formatReport(report)).not.toContain('не зарегистрировано');
    expect(report.unregistered, formatReport(report)).toEqual([]);
    expect(report.stale, formatReport(report)).toEqual([]);
    expect(report.resurrected, formatReport(report)).toEqual([]);
    expect(report.counts.changes).toBeGreaterThan(0);
    expect(report.counts.m).toBeGreaterThan(0);
    expect(report.counts.a).toBeGreaterThan(0);
  });

  it('реестр разбирается из канона, а точка сверяется с текстом канона', () => {
    const registry = parseRegistry(readFileSync(join(REPO_ROOT, CANON_PATH), 'utf8'));
    expect(registry.m.length).toBeGreaterThan(0);
    expect(registry.a.length).toBeGreaterThan(0);
    // Точка отсчёта, закреплённая в тесте, обязана быть названа и в каноне:
    // иначе текст реестра разъедется с тем, что реально сверяется.
    const canon = readFileSync(join(REPO_ROOT, CANON_PATH), 'utf8');
    expect(canon).toContain(UPSTREAM_POINT.ref);
    expect(canon).toContain(UPSTREAM_POINT.commit);
  });

  describe('мутации на изолированной фикстуре', () => {
    it('правильно оформленный форк зелёный, маски и точные пути работают', () => {
      const { dir, point } = makeFixture({
        registry: FIXTURE_REGISTRY,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: cleanFork,
      });
      const report = checkForkDivergence(dir, point);
      expect(formatReport(report, point)).toContain('расхождений в diff: 4');
      expect(report.unregistered).toEqual([]);
      expect(report.stale).toEqual([]);
      expect(report.resurrected).toEqual([]);
    });

    it('мутация: тронули апстримный файл и не внесли в реестр — красный', () => {
      const { dir, point } = makeFixture({
        registry: FIXTURE_REGISTRY,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: (fix) => {
          cleanFork(fix);
          write(fix, 'src/pages/Unregistered.tsx', 'export const b = 999;\n');
        },
      });
      const report = checkForkDivergence(dir, point);
      expect(report.unregistered).toEqual([{ status: 'M', path: 'src/pages/Unregistered.tsx' }]);
      expect(formatReport(report)).toContain('src/pages/Unregistered.tsx');
    });

    it('мутация: комментарий в незарегистрированном файле — тоже красный', () => {
      // Нормализация обязана быть безопасной: отмывай сторож комментарии,
      // в незарегистрированный апстримный файл можно было бы спрятать что угодно.
      const { dir, point } = makeFixture({
        registry: FIXTURE_REGISTRY,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: (fix) => {
          write(
            fix,
            'src/pages/Unregistered.tsx',
            '// ФОРК: спрятали правку\nexport const b = 2;\n',
          );
        },
      });
      expect(checkForkDivergence(dir, point).unregistered).toEqual([
        { status: 'M', path: 'src/pages/Unregistered.tsx' },
      ]);
    });

    it('мутация: переформатирование незарегистрированного файла ложной красноты не даёт', () => {
      const { dir, point } = makeFixture({
        registry: FIXTURE_REGISTRY,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: (fix) => {
          write(
            fix,
            'src/pages/Formatted.tsx',
            'export const c=3;\nexport function g(x:number){return x+1;}\n',
          );
        },
      });
      const report = checkForkDivergence(dir, point);
      expect(report.formattingOnly).toEqual(['src/pages/Formatted.tsx']);
      expect(report.unregistered).toEqual([]);
    });

    it('мутация: вернувшийся workflow — красный (тихое добавление при синке)', () => {
      const { dir, point } = makeFixture({
        registry: FIXTURE_REGISTRY,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: (fix) => {
          cleanFork(fix);
          write(fix, '.github/workflows/brand-new.yml', 'name: new\n');
        },
      });
      expect(checkForkDivergence(dir, point).resurrected).toContain(
        '.github/workflows/brand-new.yml',
      );
    });

    it('мутация: добавленный файл вне маски — красный', () => {
      const { dir, point } = makeFixture({
        registry: FIXTURE_REGISTRY,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: (fix) => {
          write(fix, 'src/pages/Extra.tsx', 'export const e = 5;\n');
        },
      });
      expect(checkForkDivergence(dir, point).unregistered).toEqual([
        { status: 'A', path: 'src/pages/Extra.tsx' },
      ]);
    });

    it('мутация: удалили апстримный файл без записи в реестре — красный', () => {
      const { dir, point } = makeFixture({
        registry: FIXTURE_REGISTRY,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: (fix) => {
          removeFile(fix, 'src/pages/Unregistered.tsx');
        },
      });
      expect(checkForkDivergence(dir, point).unregistered).toEqual([
        { status: 'D', path: 'src/pages/Unregistered.tsx' },
      ]);
    });

    it('мутация: патч уехал в апстрим, строка реестра осталась — красный', () => {
      const { dir, point } = makeFixture({
        registry: FIXTURE_REGISTRY,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: (fix) => {
          write(fix, 'src/simple/Own.tsx', 'export const own = 1;\n');
          removeFile(fix, 'src/pages/Doomed.tsx');
          removeFile(fix, '.github/workflows/ci.yml');
          // Registered.tsx не тронут: строка `M src/pages/Registered.tsx` мертва.
        },
      });
      expect(checkForkDivergence(dir, point).stale).toContain('M src/pages/Registered.tsx');
    });

    it('мутация: реестр не объясняет путь из блока — отказ разбора', () => {
      const { dir, point } = makeFixture({
        registry: `## Что остаётся нашим в апстримных файлах

\`\`\`fork-divergence
M src/pages/Registered.tsx
\`\`\`

## Дальше
`,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: (fix) => {
          write(fix, 'src/pages/Registered.tsx', 'export const a = 42;\n');
        },
      });
      expect(() => checkForkDivergence(dir, point)).toThrowError(/не упоминается в тексте/);
    });

    it('маска вместо точного пути для изменённого файла — отказ', () => {
      const { dir, point } = makeFixture({
        registry: `## Что остаётся нашим в апстримных файлах

\`\`\`fork-divergence
M src/pages/**
\`\`\`

## Дальше
`,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: (fix) => {
          write(fix, 'src/pages/Registered.tsx', 'export const a = 42;\n');
        },
      });
      expect(() => checkForkDivergence(dir, point)).toThrowError(/точным путём/);
    });

    it('кривая строка блока — отказ: разобрал не всё, значит патруль пустой', () => {
      const { dir, point } = makeFixture({
        registry: `## Что остаётся нашим в апстримных файлах

\`\`\`fork-divergence
M src/pages/Registered.tsx
X src/pages/Registered.tsx
\`\`\`

## Дальше
`,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: (fix) => {
          write(fix, 'src/pages/Registered.tsx', 'export const a = 42;\n');
        },
      });
      expect(() => checkForkDivergence(dir, point)).toThrowError(/неизвестный статус/);
    });

    it('блок реестра отсутствует — отказ, а не «пустой реестр, всё чисто»', () => {
      const { dir, point } = makeFixture({
        registry:
          '# Канон без блока\n\n## Что остаётся нашим в апстримных файлах\n\nТут должен быть блок.\n\n## Следи за границами\n',
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: (fix) => {
          write(fix, 'src/pages/Registered.tsx', 'export const a = 42;\n');
        },
      });
      expect(() => checkForkDivergence(dir, point)).toThrowError(/нет блока/);
    });

    it('нет апстримной точки — отказ, а не зелёный', () => {
      const { dir } = makeFixture({
        registry: FIXTURE_REGISTRY,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: cleanFork,
      });
      expect(() =>
        checkForkDivergence(dir, { ref: 'v9.9.9-net-takogo', commit: 'deadbeef' }),
      ).toThrowError(/не найдена в этом клоне/);
    });

    it('тег указал не на закреплённый коммит — отказ', () => {
      const { dir, point } = makeFixture({
        registry: FIXTURE_REGISTRY,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: cleanFork,
      });
      expect(() => checkForkDivergence(dir, { ref: point.ref, commit: 'deadbeef' })).toThrowError(
        /указывает на/,
      );
    });

    it('пустой diff — отказ: сверять не с чем, зелёный тут соврал бы', () => {
      const { dir, point } = makeFixture({
        registry: FIXTURE_REGISTRY,
        upstreamFiles: FIXTURE_UPSTREAM,
        fork: () => {
          // ни одной правки: HEAD == апстримная точка
        },
      });
      expect(() => checkForkDivergence(dir, point)).toThrowError(/пустой разбор/);
    });
  });
});

// ---------------------------------------------------------------------------
// Изоляция окружения git-вызовов. Замечание ревью раунда 1: фикстура пишет
// (`git add`, `git commit`), и окружение процесса ей передавать нельзя —
// GIT_DIR/GIT_WORK_TREE/GIT_INDEX_FILE/GIT_OBJECT_DIRECTORY перенаправили бы
// репозиторий и индекс в чужое дерево. Все значения ниже СИНТЕТИЧЕСКИЕ:
// реальных секретов тест ни читает, ни воспроизводит.
// ---------------------------------------------------------------------------

/** Вымышленное «враждебное» окружение: всё ведёт в каталог `decoy`. */
function hostileEnvSource(root: string): NodeJS.ProcessEnv {
  const decoy = join(root, 'decoy');
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    LANG: 'C.UTF-8',
    GIT_DIR: join(decoy, '.git'),
    GIT_WORK_TREE: decoy,
    GIT_INDEX_FILE: join(decoy, 'index'),
    GIT_OBJECT_DIRECTORY: join(decoy, 'objects'),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: join(decoy, 'alts'),
    GIT_COMMON_DIR: decoy,
    GIT_NAMESPACE: 'decoy',
    GIT_PREFIX: 'decoy/',
    GIT_CONFIG_GLOBAL: join(decoy, 'gitconfig'),
    GIT_CONFIG_SYSTEM: join(decoy, 'gitconfig'),
    GIT_EXEC_PATH: join(decoy, 'exec'),
    GIT_SSH_COMMAND: 'ssh -o ProxyCommand=nc',
    OPENCODE_SERVER_PASSWORD: 'synthetic-secret-a',
    AI_GATEWAY_API_KEY: 'synthetic-secret-b',
  };
}

describe('изоляция окружения git-вызовов фикстуры (#78)', () => {
  it('санитайзер не пропускает GIT_* и секреты, входной объект не трогает', () => {
    const root = mkdtempSync(join(tmpdir(), 'airshadow-fork-registry-env-'));
    tempDirs.push(root);
    const hostile = hostileEnvSource(root);
    const snapshot = { ...hostile };

    const clean = sanitizeGitEnv(hostile);

    // что осталось: только путь, локаль и свои служебные настройки
    expect(clean.PATH).toBe(hostile.PATH);
    expect(clean.HOME).toBe(hostile.HOME);
    expect(clean.LANG).toBe('C.UTF-8');
    expect(clean.GIT_CONFIG_GLOBAL).toBe('/dev/null');
    expect(clean.GIT_CONFIG_SYSTEM).toBe('/dev/null');
    expect(clean.GIT_TERMINAL_PROMPT).toBe('0');
    // что запрещено: любая GIT_* кроме наших трёх и любой секрет процесса
    const own = new Set(['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_TERMINAL_PROMPT']);
    const leaked = Object.keys(clean).filter((key) => key.startsWith('GIT_') && !own.has(key));
    expect(leaked).toEqual([]);
    expect(JSON.stringify(clean)).not.toContain('synthetic-secret');
    // входной объект не изменён и результат с ним не связан
    expect(hostile).toEqual(snapshot);
    expect(clean).not.toBe(hostile);
  });

  it('фикстура пишет в собственный индекс: подсунутый GIT_INDEX_FILE не сработал', () => {
    const root = mkdtempSync(join(tmpdir(), 'airshadow-fork-registry-write-'));
    tempDirs.push(root);
    const repo = join(root, 'repo');
    const decoy = join(root, 'decoy');
    mkdirSync(repo);
    mkdirSync(decoy);
    const env = sanitizeGitEnv(hostileEnvSource(root));
    const git = (args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', env });

    git(['init', '-q', '-b', 'main']);
    writeFileSync(join(repo, 'a.ts'), 'export const a = 1;\n');
    writeFixtureGit(repo, ['add', '-A'], env);
    writeFixtureGit(
      repo,
      [
        '-c',
        'user.name=env test',
        '-c',
        'user.email=env@invalid.invalid',
        'commit',
        '-q',
        '-m',
        'own tree',
      ],
      env,
    );

    expect(git(['rev-parse', '--show-toplevel']).trim()).toBe(realpathSync(repo));
    expect(existsSync(join(repo, '.git', 'index'))).toBe(true);
    expect(git(['ls-files']).trim()).toBe('a.ts');
    // в чужом («decoy») дереве не появилось НИЧЕГО: ни индекса, ни .git, ни объектов
    expect(readdirSync(decoy)).toEqual([]);
  });

  it('без санитизации та же подсказка увела бы дерево — проверка видит это до записи', () => {
    const root = mkdtempSync(join(tmpdir(), 'airshadow-fork-registry-own-'));
    tempDirs.push(root);
    const repo = join(root, 'repo');
    const decoy = join(root, 'decoy');
    mkdirSync(repo);
    mkdirSync(decoy);
    const clean = sanitizeGitEnv(hostileEnvSource(root));
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo, env: clean });

    // Read-only вызов НЕ санитизированным окружением — ровно та опасность,
    // от которой sanitizer защищает: git отвечает за чужой work-tree.
    const hostile = { ...clean, GIT_DIR: join(repo, '.git'), GIT_WORK_TREE: decoy };
    expect(() => assertOwnedTree(repo, hostile)).toThrowError(/назвал рабочим деревом/);
    // со своим окружением то же дерево проходит проверку
    expect(() => assertOwnedTree(repo, clean)).not.toThrow();
  });

  it.each(['gitfile', 'symlink', 'GIT_DIR'])(
    'чужой Git-dir (%s) запрещён только для записи',
    (redirect) => {
      const root = mkdtempSync(join(tmpdir(), 'airshadow-fork-registry-gitdir-'));
      tempDirs.push(root);
      const repo = join(root, 'repo');
      const external = join(root, 'external');
      mkdirSync(repo);
      mkdirSync(external);
      const clean = gitEnv();
      runGit(external, ['init', '-q', '-b', 'main'], clean);
      const gitDir = join(realpathSync(external), '.git');
      let env = clean;
      if (redirect === 'gitfile') {
        writeFileSync(join(repo, '.git'), `gitdir: ${gitDir}\n`);
      } else if (redirect === 'symlink') {
        symlinkSync(gitDir, join(repo, '.git'), 'junction');
      } else {
        runGit(repo, ['init', '-q', '-b', 'main'], clean);
        env = { ...clean, GIT_DIR: gitDir, GIT_WORK_TREE: repo };
      }

      // После init только проверки: add/commit во внешний репозиторий не вызываются.
      expect(assertOwnedTree(repo, env)).toBe(realpathSync(repo));
      expect(realpathSync(runGit(repo, ['rev-parse', '--absolute-git-dir'], env).trim())).toBe(
        gitDir,
      );
      expect(() => assertWritableFixture(repo, env)).toThrowError(/нужен собственный каталог/);
      expect(existsSync(join(gitDir, 'index'))).toBe(false);
    },
  );

  it('подменённый индекс запрещён для записи даже при своём каталоге .git', () => {
    const root = mkdtempSync(join(tmpdir(), 'airshadow-fork-registry-index-'));
    tempDirs.push(root);
    const env = gitEnv();
    runGit(root, ['init', '-q', '-b', 'main'], env);
    const externalIndex = join(realpathSync(root), 'outside-index');
    expect(() =>
      assertWritableFixture(root, { ...env, GIT_INDEX_FILE: externalIndex }),
    ).toThrowError(/нужен собственный индекс/);
    // На Windows создание файловой ссылки может требовать привилегий.
    if (process.platform !== 'win32') {
      symlinkSync(externalIndex, join(root, '.git', 'index'), 'file');
      expect(() => assertWritableFixture(root, env)).toThrowError(/нужен собственный индекс/);
    }
    expect(existsSync(externalIndex)).toBe(false);
  });

  it('прогон фикстуры не меняет process.env теста', () => {
    const snapshot = () =>
      Object.entries(process.env).map(([key, value]) => `${key}=${value ?? ''}`);
    const before = snapshot();
    const { dir, point } = makeFixture({
      registry: FIXTURE_REGISTRY,
      upstreamFiles: FIXTURE_UPSTREAM,
      fork: cleanFork,
    });
    const report = checkForkDivergence(dir, point);
    expect(report.unregistered).toEqual([]);
    expect(snapshot()).toEqual(before);
  });

  it('точка отсчёта разрешается строго refs/tags/: ссылка refs/ её не подменяет', () => {
    const { dir, point } = makeFixture({
      registry: FIXTURE_REGISTRY,
      upstreamFiles: FIXTURE_UPSTREAM,
      fork: cleanFork,
    });
    const head = runGit(dir, ['rev-parse', 'HEAD']).trim();
    expect(head).not.toBe(point.commit);
    // Синтетическая подмена: git разрешает голое имя по порядку
    // refs/<имя> → refs/tags/<имя>, то есть refs/ стоит ВЫШЕ тега.
    writeFixtureGit(dir, ['update-ref', `refs/${point.ref}`, head], gitEnv());
    expect(runGit(dir, ['rev-parse', '--verify', '--quiet', `${point.ref}^{commit}`]).trim()).toBe(
      head,
    );
    // сторож обязан взять именно тег
    expect(resolveUpstreamCommit(dir, point)).toBe(point.commit);
    expect(checkForkDivergence(dir, point).counts.changes).toBe(4);
  });
});
