/*
 * Linker script of the raw binary written on the floppy: all the sections one after the other,
 * at the address where bootblock.s loads them. "vlink -mall" makes the executable of the
 * debugger with the same layout: a single hunk.
 */
SECTIONS
{
  . = 0x40000;
  code : { *(*) }
}
