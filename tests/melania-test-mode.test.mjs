import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createMelaniaHandoffRouter } from "../melania/handoff-router.js";

test("modo de prueba cierra las rutas de agenda del gateway; sin él siguen activas", async () => {
  const saved = { phones: process.env.ANTONIA_TEST_PHONES, token: process.env.CONFIRMATIONS_HANDOFF_TOKEN };
  process.env.CONFIRMATIONS_HANDOFF_TOKEN = "prueba";
  const server = express().use(express.json()).use("/melania", createMelaniaHandoffRouter()).listen(0);
  const post = async (path) => (await fetch(`http://127.0.0.1:${server.address().port}/melania/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer prueba" }, body: "{}",
  })).status;
  try {
    process.env.ANTONIA_TEST_PHONES = "+56900000001";
    for (const path of ["appointment-direct", "reschedule-direct", "start-from-confirmation"]) assert.equal(await post(path), 503);
    delete process.env.ANTONIA_TEST_PHONES;
    assert.equal(await post("appointment-direct"), 400);
  } finally {
    server.close();
    for (const [key, value] of [["ANTONIA_TEST_PHONES", saved.phones], ["CONFIRMATIONS_HANDOFF_TOKEN", saved.token]])
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});
