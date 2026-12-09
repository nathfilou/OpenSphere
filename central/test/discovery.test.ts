import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDomain } from '../src/discovery/consumer.js';

test('accepte un eTLD+1 simple', () => {
  assert.equal(normalizeDomain('example.com'), 'example.com');
});

test('normalise www et case', () => {
  assert.equal(normalizeDomain('WWW.Example.COM.'), 'example.com');
});

test('ramène un sous-domaine au eTLD+1', () => {
  assert.equal(normalizeDomain('a.b.example.co.uk'), 'example.co.uk');
});

test('rejette un domaine invalide', () => {
  assert.equal(normalizeDomain('not a domain'), null);
  assert.equal(normalizeDomain(''), null);
  assert.equal(normalizeDomain(undefined), null);
  assert.equal(normalizeDomain(123), null);
});

test('rejette les TLD inconnus', () => {
  assert.equal(normalizeDomain('foo.invalidtld'), null);
});

test('accepte une IP publique comme hostname mais pas comme domaine', () => {
  // tldts rejette l'IP en tant que domaine ICANN
  assert.equal(normalizeDomain('192.0.2.1'), null);
});