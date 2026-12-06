import { sql } from "drizzle-orm";
import { catalogCategories } from "../../app/(shop)/catalog/catalog-data.ts";
import type { Database } from "../db/index.ts";
import { departmentMappings, type DepartmentMappingRow } from "../db/schema.ts";
import { headerKey } from "./columns.ts";

/** Department mappings keyed the way the sheet parser looks them up. */
export async function loadDepartmentMap(db: Database): Promise<Map<string, string | null>> {
  const rows = await db.select().from(departmentMappings);
  return new Map(rows.map((row) => [row.department, row.categoryId]));
}

export async function listDepartmentMappings(db: Database): Promise<DepartmentMappingRow[]> {
  return db.select().from(departmentMappings).orderBy(departmentMappings.label);
}

export class MappingError extends Error {}

/**
 * Saves department -> category mappings. categoryId null means "don't list
 * items from this department online".
 */
export async function saveDepartmentMappings(db: Database, mappings: unknown): Promise<number> {
  if (!Array.isArray(mappings) || mappings.length > 500) throw new MappingError("Send a list of department mappings.");
  const rows = mappings.map((entry) => {
    const { department, categoryId } = (entry ?? {}) as Record<string, unknown>;
    const label = typeof department === "string" ? department.trim().slice(0, 80) : "";
    const key = headerKey(label);
    if (!key) throw new MappingError("Every mapping needs a department name.");
    if (categoryId !== null && !catalogCategories.some((category) => category.id === categoryId)) {
      throw new MappingError(`Unknown category for "${label}".`);
    }
    return { department: key, label, categoryId: categoryId as string | null };
  });
  for (const row of rows) {
    await db
      .insert(departmentMappings)
      .values(row)
      .onConflictDoUpdate({
        target: departmentMappings.department,
        set: { label: row.label, categoryId: row.categoryId, updatedAt: sql`CURRENT_TIMESTAMP` },
      });
  }
  return rows.length;
}

export async function deleteDepartmentMapping(db: Database, department: string): Promise<void> {
  await db.delete(departmentMappings).where(sql`${departmentMappings.department} = ${headerKey(department)}`);
}
