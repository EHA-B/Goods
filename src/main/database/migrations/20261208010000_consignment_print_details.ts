import type { Knex } from "knex";

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasColumn("consignment_settlements", "print_details"))) {
    await knex.schema.alterTable("consignment_settlements", (table) => {
      table.text("print_details").nullable();
    });
  }
}

export async function down(knex: Knex): Promise<void> {
  if (await knex.schema.hasColumn("consignment_settlements", "print_details")) {
    await knex.schema.alterTable("consignment_settlements", (table) => table.dropColumn("print_details"));
  }
}
