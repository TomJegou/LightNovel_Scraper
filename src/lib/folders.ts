import "server-only";

import { getPool, query } from "@/lib/db";

export type Folder = {
  id: number;
  name: string;
  /** null = at the library root. */
  parentId: number | null;
};

export const MAX_FOLDER_NAME = 100;
/** Deepest allowed nesting (root folder = depth 1). */
export const MAX_FOLDER_DEPTH = 8;

export class FolderError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** null / undefined = root; a positive integer = a folder id; anything else = invalid. */
export function parseFolderRef(raw: unknown): number | null | "invalid" {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number" && Number.isInteger(raw) && raw > 0) return raw;
  return "invalid";
}

/** Trimmed, single-spaced name, or throws a 400. */
export function cleanFolderName(raw: unknown): string {
  if (typeof raw !== "string") throw new FolderError("Missing folder name", 400);
  const name = raw.replace(/\s+/g, " ").trim();
  if (name.length === 0) throw new FolderError("Folder name is empty", 400);
  if (name.length > MAX_FOLDER_NAME) {
    throw new FolderError(`Folder name is longer than ${MAX_FOLDER_NAME} characters`, 400);
  }
  return name;
}

export async function listFolders(userId: number): Promise<Folder[]> {
  const rows = await query<{ id: number; name: string; parent_id: number | null }>(
    `SELECT id, name, parent_id FROM folders WHERE user_id = $1 ORDER BY id`,
    [userId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, parentId: r.parent_id }));
}

/** Ids from `folderId` up to the root, `folderId` first. Empty if not the user's. */
async function ancestry(userId: number, folderId: number): Promise<number[]> {
  const rows = await query<{ id: number }>(
    `WITH RECURSIVE up AS (
       SELECT id, parent_id, 1 AS depth FROM folders WHERE id = $1 AND user_id = $2
       UNION ALL
       SELECT f.id, f.parent_id, up.depth + 1
       FROM folders f JOIN up ON f.id = up.parent_id
       WHERE up.depth < 64
     )
     SELECT id FROM up ORDER BY depth`,
    [folderId, userId],
  );
  return rows.map((r) => r.id);
}

/** Height of the subtree under `folderId` (a leaf = 1). */
async function subtreeHeight(folderId: number): Promise<number> {
  const [row] = await query<{ h: number }>(
    `WITH RECURSIVE down AS (
       SELECT id, 1 AS depth FROM folders WHERE id = $1
       UNION ALL
       SELECT f.id, down.depth + 1 FROM folders f JOIN down ON f.parent_id = down.id
       WHERE down.depth < 64
     )
     SELECT max(depth)::int AS h FROM down`,
    [folderId],
  );
  return row?.h ?? 1;
}

function uniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: string }).code === "23505";
}

async function checkParent(userId: number, parentId: number | null, height: number) {
  if (parentId === null) return;
  const chain = await ancestry(userId, parentId);
  if (chain.length === 0) throw new FolderError("Parent folder not found", 404);
  if (chain.length + height > MAX_FOLDER_DEPTH) {
    throw new FolderError(`Folders can be nested ${MAX_FOLDER_DEPTH} levels deep at most`, 400);
  }
}

export async function createFolder(
  userId: number,
  name: string,
  parentId: number | null,
): Promise<Folder> {
  await checkParent(userId, parentId, 1);
  try {
    const [row] = await query<{ id: number }>(
      `INSERT INTO folders (user_id, parent_id, name) VALUES ($1, $2, $3) RETURNING id`,
      [userId, parentId, name],
    );
    return { id: row.id, name, parentId };
  } catch (e) {
    if (uniqueViolation(e)) throw new FolderError("A folder with that name already exists here", 409);
    throw e;
  }
}

/** Rename and/or move a folder (not into itself or one of its subfolders). */
export async function updateFolder(
  userId: number,
  folderId: number,
  changes: { name?: string; parentId?: number | null },
): Promise<Folder> {
  const [current] = await query<{ name: string; parent_id: number | null }>(
    `SELECT name, parent_id FROM folders WHERE id = $1 AND user_id = $2`,
    [folderId, userId],
  );
  if (!current) throw new FolderError("Folder not found", 404);

  const name = changes.name ?? current.name;
  const parentId = changes.parentId === undefined ? current.parent_id : changes.parentId;
  if (parentId !== current.parent_id) {
    if (parentId !== null && (await ancestry(userId, parentId)).includes(folderId)) {
      throw new FolderError("A folder cannot be moved into itself", 400);
    }
    await checkParent(userId, parentId, await subtreeHeight(folderId));
  }
  try {
    await query(`UPDATE folders SET name = $3, parent_id = $4 WHERE id = $1 AND user_id = $2`, [
      folderId,
      userId,
      name,
      parentId,
    ]);
  } catch (e) {
    if (uniqueViolation(e)) throw new FolderError("A folder with that name already exists here", 409);
    throw e;
  }
  return { id: folderId, name, parentId };
}

/**
 * Delete a folder without losing anything: its books and subfolders move
 * up to its parent. A subfolder whose name is already taken there gets a
 * " (2)" suffix.
 */
export async function deleteFolder(userId: number, folderId: number): Promise<boolean> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ parent_id: number | null }>(
      `SELECT parent_id FROM folders WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [folderId, userId],
    );
    if (rows.length === 0) {
      await client.query("ROLLBACK");
      return false;
    }
    const parentId = rows[0].parent_id;
    await client.query(
      `UPDATE user_books SET folder_id = $3 WHERE user_id = $1 AND folder_id = $2`,
      [userId, folderId, parentId],
    );
    const children = await client.query<{ id: number; name: string }>(
      `SELECT id, name FROM folders WHERE parent_id = $1 ORDER BY id`,
      [folderId],
    );
    for (const child of children.rows) {
      for (let n = 1; ; n++) {
        const name =
          n === 1 ? child.name : `${child.name.slice(0, MAX_FOLDER_NAME - 6)} (${n})`;
        await client.query("SAVEPOINT move_child");
        try {
          await client.query(`UPDATE folders SET parent_id = $2, name = $3 WHERE id = $1`, [
            child.id,
            parentId,
            name,
          ]);
          await client.query("RELEASE SAVEPOINT move_child");
          break;
        } catch (e) {
          await client.query("ROLLBACK TO SAVEPOINT move_child");
          if (!uniqueViolation(e) || n > 50) throw e;
        }
      }
    }
    await client.query(`DELETE FROM folders WHERE id = $1`, [folderId]);
    await client.query("COMMIT");
    return true;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
