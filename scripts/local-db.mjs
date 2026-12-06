import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdirSync} from 'node:fs';
export function localDb(path=':memory:') {
 const sqlite=new DatabaseSync(path);
 if(!sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='documents'").get())sqlite.exec(readFileSync(new URL('../drizzle/0000_documents.sql',import.meta.url),'utf8'));
 return {sqlite,prepare(sql){return {bind(...args){const q=sqlite.prepare(sql);return {
  async first(){return q.get(...args)??null;},
  async all(){return {results:q.all(...args)};},
  async run(){return {meta:{changes:Number(q.run(...args).changes)}};}
 };}};}};
}
