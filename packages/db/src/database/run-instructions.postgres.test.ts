import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { expect, it } from "vitest";

const migration = (name: string) =>
  readFileSync(new URL(`../../prisma/migrations/${name}/migration.sql`, import.meta.url), "utf8");

it.runIf(process.env.VERIFY_DATABASE === "1" && !!process.env.DATABASE_URL)(
  "moves instructions without losing first-day work, helper reports, callbacks or account cleanup",
  async () => {
    const client = new Client({
      connectionString: process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL,
    });
    await client.connect();
    const schema = `instructions_${randomUUID().replaceAll("-", "")}`;
    try {
      await client.query(`CREATE SCHEMA "${schema}"; SET search_path TO "${schema}";
        CREATE TABLE "user" (id text PRIMARY KEY);
        CREATE TABLE tasks (
          id text PRIMARY KEY, "spaceId" text DEFAULT 'space', "threadId" text DEFAULT 'thread',
          "botId" text DEFAULT 'bot', "userId" text DEFAULT 'owner', status text DEFAULT 'queued',
          prompt text NOT NULL, "firstDay" boolean DEFAULT false, "routinePromptRaw" boolean DEFAULT false,
          "routinePromptSnapshot" boolean DEFAULT false, "routinePromptLength" integer,
          "routineScript" text, "codeModeActivity" text, "createdAt" timestamp DEFAULT now(), "updatedAt" timestamp DEFAULT now()
        );
        CREATE TABLE runs (
          id text PRIMARY KEY, "taskId" text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          "spaceId" text DEFAULT 'space', "threadId" text DEFAULT 'thread', "botId" text DEFAULT 'bot',
          "userId" text DEFAULT 'owner', status text DEFAULT 'queued', "helperReport" text, trigger text DEFAULT 'skill', "completedAt" timestamp,
          "createdAt" timestamp DEFAULT now(), "updatedAt" timestamp DEFAULT now()
        );
        CREATE INDEX "runs_taskId_idx" ON runs ("taskId");
        CREATE TABLE task_callbacks ("taskId" text REFERENCES tasks(id) ON DELETE CASCADE);
        CREATE TABLE external_effects ("runId" text, "approvedEmailRecipients" text[]);
        INSERT INTO "user" VALUES ('owner');
        INSERT INTO tasks (id,prompt,"firstDay","routineScript","codeModeActivity")
          VALUES ('prior','rkz1:prompt',true,'rkz1:script','rkz1:activity'),('orphan','rkz1:unpaired',false,null,null),
            ('in-flight','still writing',false,null,null);
        INSERT INTO runs (id,"taskId","helperReport") VALUES ('run','prior','waiting');
        INSERT INTO task_callbacks VALUES ('prior');
        INSERT INTO external_effects VALUES ('run',ARRAY['test@example.invalid']);`);
      await client.query(migration("20270314000200_member_activity_teardown"));
      await client.query(migration("20270320000105_runs_task_id_key"));
      await client.query(migration("20270320000107_run_instructions"));
      const backfill = migration("20270320000108_backfill_run_instructions");
      await client.query(backfill);
      await client.query(`INSERT INTO runs (id,"taskId") VALUES ('late-run','in-flight')`);
      const prior = async () => (await client.query("SELECT * FROM runs WHERE id='run'")).rows[0];
      expect(await prior()).toMatchObject({
        taskId: "prior",
        prompt: "rkz1:prompt",
        firstDay: true,
        routineScript: "rkz1:script",
        codeModeActivity: "rkz1:activity",
        helperReport: "waiting",
      });
      await client.query(`INSERT INTO tasks (id,prompt) VALUES ('old','old prompt')`);
      await expect(
        client.query(`INSERT INTO runs (id,"taskId","userId") VALUES ('wrong','old','other')`),
      ).rejects.toThrow("across run owners");
      await client.query(`INSERT INTO runs (id,"taskId") VALUES ('old-run','old');
        UPDATE tasks SET "firstDay"=true WHERE id='old';
        INSERT INTO runs (id,"taskId",prompt,"firstDay") VALUES ('new-run','new','new prompt',true)`);
      expect((await client.query("SELECT * FROM runs WHERE id='old-run'")).rows[0]).toMatchObject({
        prompt: "old prompt",
        firstDay: true,
      });
      expect((await client.query("SELECT * FROM tasks WHERE id='new'")).rows[0]).toMatchObject({
        prompt: "new prompt",
        firstDay: true,
      });
      await client.query(migration("20270320000109_retire_tasks"));
      expect(
        (
          await client.query(`SELECT "taskId", prompt, status, "completedAt" IS NOT NULL AS settled
        FROM runs WHERE "taskId" IN ('in-flight','orphan') ORDER BY "taskId"`)
        ).rows,
      ).toEqual([
        { taskId: "in-flight", prompt: "still writing", status: "queued", settled: false },
        { taskId: "orphan", prompt: "rkz1:unpaired", status: "cancelled", settled: true },
      ]);
      await client.query(`DELETE FROM "user" WHERE id='owner'`);
      expect(await prior()).toMatchObject({ codeModeActivity: null, helperReport: "waiting" });
      expect(
        (await client.query("SELECT * FROM external_effects")).rows[0].approvedEmailRecipients,
      ).toEqual([]);
      expect((await client.query("SELECT * FROM task_callbacks")).rows).toEqual([
        { taskId: "prior" },
      ]);
      await client.query("DELETE FROM runs WHERE id='run'");
      expect((await client.query("SELECT * FROM task_callbacks")).rows).toEqual([]);
    } finally {
      await client.query("ROLLBACK");
      await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await client.end();
    }
  },
);
