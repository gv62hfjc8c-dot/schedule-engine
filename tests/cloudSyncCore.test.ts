import test from "node:test";
import assert from "node:assert/strict";
import {decideSync} from "../src/cloudSyncCore";

const old={revision:3,fingerprint:"old"};
test("PR103: primeiro Mac inicia upload explícito e iPhone vazio descarrega",()=>{
  assert.equal(decideSync("local",null,null,null),"first_upload");
  assert.equal(decideSync(null,"remote",1,null),"download");
  assert.equal(decideSync(null,null,null,null),"empty");
});
test("PR103: cópia local sem alterações recebe revisão remota",()=>{
  assert.equal(decideSync("old","new",4,old),"download");
  assert.equal(decideSync("same","same",4,old),"same");
});
test("PR103: edição local avança apenas quando a revisão da cloud não mudou",()=>{
  assert.equal(decideSync("edited","old",3,old),"upload");
  assert.equal(decideSync("edited","new",4,old),"conflict");
});
test("PR103: nunca substitui implicitamente duas cópias independentes",()=>{
  assert.equal(decideSync("local","remote",1,null),"conflict");
  assert.equal(decideSync("local",null,null,old),"conflict");
  assert.equal(decideSync(null,"remote",4,old),"conflict",
    "a remoção inesperada do conteúdo local não deve ser reposta em silêncio");
});
