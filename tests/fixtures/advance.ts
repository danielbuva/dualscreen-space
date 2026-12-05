/** Original test program. Draws one pixel from SRAM and plays a square-wave tone. */
export function advanceTestRom() {
  const rom = new Uint8Array(512);
  const view = new DataView(rom.buffer);
  view.setUint32(0, 0xea00002e, true); // b 0xc0
  rom.set(new TextEncoder().encode("Advance TestADVT"), 0xa0);
  rom[0xb2] = 0x96;
  const sum = rom.subarray(0xa0, 0xbd).reduce((total, byte) => total + byte, 0);
  rom[0xbd] = (-sum - 0x19) & 0xff;
  const program = [
    0xe3a00301, // mov r0, #0x04000000 (I/O)
    0xe59f1060, // ldr r1, =0x0403
    0xe1c010b0, // strh r1, [r0] (bitmap mode, background 2)
    0xe3a01080, // mov r1, #0x80
    0xe1c018b4, // strh r1, [r0, #0x84] (sound enable)
    0xe59f1054, // ldr r1, =0x1177
    0xe1c018b0, // strh r1, [r0, #0x80] (square channel routed to both speakers)
    0xe3a01002, // mov r1, #2
    0xe1c018b2, // strh r1, [r0, #0x82] (sound output level)
    0xe3a01a0f, // mov r1, #0xf000
    0xe1c016b2, // strh r1, [r0, #0x62] (envelope)
    0xe3a01c87, // mov r1, #0x8700
    0xe1c016b4, // strh r1, [r0, #0x64] (start tone)
    0xe3a02406, // mov r2, #0x06000000 (video RAM)
    0xe3a0340e, // mov r3, #0x0e000000 (SRAM)
    0xe59f5030, // ldr r5, =0x04000130 (key state)
    0xe5d34000, // loop: ldrb r4, [r3]
    0xe1d560b0, // ldrh r6, [r5]
    0xe1a07004, // mov r7, r4
    0xe3160c02, // tst r6, #0x200 (L held)
    0x03a0701f, // moveq r7, #31 (red)
    0xe3160c01, // tst r6, #0x100 (R held)
    0x03a070e0, // moveq r7, #224 (green)
    0xe1540007, // cmp r4, r7
    0x15c37000, // strbne r7, [r3]
    0xe1c270b0, // strh r7, [r2]
    0xeafffff4, // b loop
    0x00000403, 0x00001177, 0x04000130, // literal pool
  ];
  program.forEach((instruction, i) => view.setUint32(0xc0 + i * 4, instruction, true));
  return rom;
}
