;==============================================================================
; Used by all the examples: registers, constants, macros and shared routines
;==============================================================================
              INCDIR      "include"
              INCLUDE     "hw.i"
              INCLUDE     "funcdef.i"
              INCLUDE     "hardware/cia.i"

CIAA          = $bfe001
PLANE_BYTES   = 320/8                                    ; a line of a bitplane
SCREEN_MEMORY = 61440                                    ; size of screen_memory

; Waits for the end of the blit
WAITBLIT      MACRO
              tst.w       DMACONR(a5)                    ; bug of the first Agnus
.blit\@:
              btst        #6,DMACONR(a5)
              bne.s       .blit\@
              ENDM

; Start of a copper list: a 320x256 picture. \1: number of bitplanes
DISPLAY       MACRO
              dc.w        DIWSTRT,$2c81,DIWSTOP,$2cc1    ; window: from line $2c to line $12c
              dc.w        DDFSTRT,$0038,DDFSTOP,$00d0    ; when the bitplanes are read in a line
              dc.w        BPLCON0,((\1)<<12)+$200,BPLCON1,0,BPLCON2,$24
              dc.w        BPL1MOD,0,BPL2MOD,0
              ENDM

; The routines of the menu (gencop.s) for the examples. Every example is called with
; a5 = CUSTOM, all the DMA off and screen_memory cleared. It can change all the
; registers, except a5 and a7.
;   wait_frame      waits for the start of the next picture
;   wait_line       waits for the beam. d0: line (1 to 255)
;   stop_asked      left button or Esc? (bne: yes)
;   write_pointer   writes an address in 2 moves of a copper list. d0: address, a0: moves
;   screen_memory   chip memory, for anything
;   sine            256 values * 16384, and 64 more for the cosine
