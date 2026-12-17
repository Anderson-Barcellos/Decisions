import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SqliteWorkspaceStore } from './sqliteStore';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('SQLite store seeds all 4 modes and persists mutations across close/reopen', () => {
  const dir = makeTempDir('prumo-sqlite-test-');
  const dbPath = path.join(dir, 'prumo-trama.sqlite');

  try {
    const store1 = new SqliteWorkspaceStore(dbPath);
    const ws = store1.getOwnerWorkspace('pesquisadora-local');
    assert.equal(ws.notebooks.length, 1);
    assert.ok(ws.documents.length >= 3);
    assert.ok(ws.reviews.length >= 1);
    assert.equal(ws.comprehensibilityRuns.length, 1);
    assert.equal(ws.didacticAnalyses.length, 2);
    assert.equal(ws.aiEvalRounds.length, 3);

    // Mutate across all new modes
    ws.notebooks[0].title = 'Caderno Persistido em SQLite';
    ws.comprehensibilityRuns[0].segments[0].humanValidation = {
      verdict: 'concordo',
      note: 'Faz sentido para iniciantes.',
      updatedAt: '2026-12-16T17:10:00.000Z',
    };
    ws.didacticAnalyses[0].authorName = 'Autor Editado';
    ws.aiEvalRounds[0].userNote = 'Nota atualizada no SQLite';
    ws.commandReceipts['cmd_test_1'] = { ok: true };
    ws.deletedIds.push('doc_deleted_example');
    store1.saveOwnerWorkspace(ws);

    const stats = store1.getStats();
    assert.equal(stats.comprehensibilityRuns, 1);
    assert.equal(stats.didacticAnalyses, 2);
    assert.equal(stats.aiEvalRounds, 3);
    store1.close();

    // Reopen fresh instance against same SQLite file
    const store2 = new SqliteWorkspaceStore(dbPath);
    const reloaded = store2.getOwnerWorkspace('pesquisadora-local');
    assert.equal(reloaded.notebooks[0].title, 'Caderno Persistido em SQLite');
    assert.equal(
      reloaded.comprehensibilityRuns[0].segments[0].humanValidation?.verdict,
      'concordo',
    );
    assert.equal(reloaded.didacticAnalyses[0].authorName, 'Autor Editado');
    assert.equal(reloaded.aiEvalRounds[0].userNote, 'Nota atualizada no SQLite');
    assert.equal(store2.isEntityDeleted('pesquisadora-local', 'doc_deleted_example'), true);
    store2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SQLite store isolates separate owners even with identical seeded IDs', () => {
  const dir = makeTempDir('prumo-sqlite-owners-');
  const dbPath = path.join(dir, 'prumo-trama.sqlite');

  try {
    const store = new SqliteWorkspaceStore(dbPath);
    const ownerA = store.getOwnerWorkspace('owner-a');
    ownerA.notebooks[0].title = 'Caderno A';
    store.saveOwnerWorkspace(ownerA);

    const ownerB = store.getOwnerWorkspace('owner-b');
    ownerB.notebooks[0].title = 'Caderno B';
    store.saveOwnerWorkspace(ownerB);

    const reloadedA = store.getOwnerWorkspace('owner-a');
    const reloadedB = store.getOwnerWorkspace('owner-b');
    assert.equal(reloadedA.notebooks[0].id, reloadedB.notebooks[0].id);
    assert.equal(reloadedA.notebooks[0].title, 'Caderno A');
    assert.equal(reloadedB.notebooks[0].title, 'Caderno B');
    assert.equal(store.getStats().owners, 2);
    assert.equal(store.getStats().comprehensibilityRuns, 2);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
