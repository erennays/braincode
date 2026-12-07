import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`
    PRAGMA table_info(projection_projects)
  `;
  if (columns.some((column) => column.name === "shared_workspace")) return;
  yield* sql`
    ALTER TABLE projection_projects
    ADD COLUMN shared_workspace INTEGER NOT NULL DEFAULT 0
  `;
});
