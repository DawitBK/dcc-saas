import { describe, expect, it } from 'vitest';
import { MEDIA_TYPES } from '@dcc/contracts';
import { sniffMediaType } from '../src/modules/content/media.service';

const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(
    parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))),
  );
const pad = (b: Buffer, n = 64) => Buffer.concat([b, Buffer.alloc(n)]);
const ZIP = [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00];

describe('what DCC says a file is, from its own bytes', () => {
  const samples: [string, Buffer][] = [
    ['image/jpeg', pad(bytes([0xff, 0xd8, 0xff, 0xe0]))],
    ['image/png', pad(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
    ['image/gif', pad(bytes('GIF89a'))],
    ['image/webp', pad(bytes('RIFF', [0, 0, 0, 0], 'WEBP'))],
    ['video/mp4', pad(bytes([0, 0, 0, 0x18], 'ftypisom'))],
    ['video/quicktime', pad(bytes([0, 0, 0, 0x14], 'ftypqt  '))],
    ['video/webm', pad(bytes([0x1a, 0x45, 0xdf, 0xa3]))],
    ['audio/mpeg', pad(bytes('ID3', [4, 0, 0]))],
    ['audio/mpeg', pad(bytes([0xff, 0xfb, 0x90, 0x44]))],
    ['audio/mp4', pad(bytes([0, 0, 0, 0x1c], 'ftypM4A '))],
    ['audio/wav', pad(bytes('RIFF', [0x24, 8, 0, 0], 'WAVEfmt '))],
    ['audio/ogg', pad(bytes('OggS', [0, 2]))],
    ['audio/flac', pad(bytes('fLaC', [0, 0, 0, 0x22]))],
    ['application/pdf', pad(bytes('%PDF-1.7\n'))],
    [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      pad(bytes(ZIP, '[Content_Types].xml', [0], 'word/document.xml')),
    ],
    [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pad(bytes(ZIP, '[Content_Types].xml', [0], 'xl/workbook.xml')),
    ],
    [
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      pad(bytes(ZIP, '[Content_Types].xml', [0], 'ppt/presentation.xml')),
    ],
  ];

  it.each(samples)('recognises %s', (mime, buffer) => {
    expect(sniffMediaType(buffer)).toBe(mime);
    // a type the sniffer names is a type the contract accepts
    expect(MEDIA_TYPES[mime]).toBeDefined();
  });

  it('refuses what is not on the list: a plain zip, a script, a web page, an empty file, an executable', () => {
    expect(sniffMediaType(pad(bytes(ZIP, 'something/else.txt')))).toBeNull();
    expect(sniffMediaType(pad(bytes('#!/bin/sh\necho hi')))).toBeNull();
    expect(sniffMediaType(pad(bytes('<html><script>alert(1)</script>')))).toBeNull();
    expect(sniffMediaType(pad(bytes('MZ')))).toBeNull();
    expect(sniffMediaType(Buffer.alloc(0))).toBeNull();
  });
});
