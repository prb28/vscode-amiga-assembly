;==============================================================================
; In parallel: the CPU works while the blitter copies
;
; The same computation is run 3 times in each picture. The color of the screen
; shows the time it takes, as the beam goes on while the CPU works:
;   blue: the CPU computes
;   red : the CPU has finished, and waits for the blitter
;
;   top   : the CPU alone
;   middle: the blitter copies at the same time. They share the bus: both are
;           slower, but the two are finished sooner than one after the other
;   bottom: same, but with BLTPRI the blitter never leaves the bus to the CPU:
;           the computation is stopped until the end of the copy
;
; In "Inside the Amiga": compare the CPU row in the 3 blue areas. In the middle,
; a red line marks the slots that the CPU asked for, and that the blitter kept.
; At the bottom, the CPU is stopped until the end of the blit.
;==============================================================================
              INCLUDE     "include/example.i"

BLIT_LINES    = 200
BLIT_WORDS    = 20
COPY_SIZE     = BLIT_LINES*BLIT_WORDS*2
VALUES        = 300                                      ; numbers to add
BLTPRI        = $0400                                    ; bit of DMACON: the blitter first

COLOR_IDLE    = $112
COLOR_WORK    = $28e
COLOR_WAIT    = $e33

              XDEF        parallel_example
              XREF        wait_frame,wait_line,stop_asked,screen_memory
              SECTION     code,CODE
;==============================================================================
parallel_example:
              lea         screen_memory,a0               ; something to copy: oblique stripes
              move.l      #$ffff0000,d0
              move.w      #BLIT_LINES-1,d7
.line:
              moveq       #(BLIT_WORDS/2)-1,d6
.stripe:
              move.l      d0,(a0)+
              dbf         d6,.stripe
              rol.l       #1,d0
              dbf         d7,.line

              move.l      #copper_list,COP1LC(a5)
              move.w      d0,COPJMP1(a5)
              bsr         wait_frame
              move.w      #$82c0,DMACON(a5)              ; copper and blitter
.loop:
              moveq       #$40,d0                        ; 1. the CPU alone
              bsr         wait_line
              move.w      #COLOR_WORK,COLOR00(a5)
              bsr         compute
              move.w      #COLOR_IDLE,COLOR00(a5)

              moveq       #$70,d0                        ; 2. with the blitter
              bsr         wait_line
              bsr.s       both

              move.w      #$b8,d0                        ; 3. with the blitter, that has the priority
              bsr         wait_line
              move.w      #$8000+BLTPRI,DMACON(a5)
              bsr.s       both
              move.w      #BLTPRI,DMACON(a5)

              bsr         wait_frame
              bsr         stop_asked
              beq.s       .loop
              rts

both:
              move.w      #COLOR_WORK,COLOR00(a5)
              bsr.s       start_copy
              bsr.s       compute
              move.w      #COLOR_WAIT,COLOR00(a5)
              WAITBLIT
              move.w      #COLOR_IDLE,COLOR00(a5)
              rts

; The blitter copies a block of memory: from A to D
start_copy:
              move.l      #$09f00000,BLTCON0(a5)         ; D = A
              move.l      #-1,BLTAFWM(a5)
              move.l      #0,BLTAMOD(a5)                 ; and BLTDMOD
              move.l      #screen_memory,BLTAPT(a5)
              move.l      #screen_memory+COPY_SIZE,BLTDPT(a5)
              move.w      #(BLIT_LINES<<6)+BLIT_WORDS,BLTSIZE(a5)
              rts

; The CPU adds numbers: it needs the bus for each instruction, and for each number
compute:
              lea         screen_memory,a0
              moveq       #0,d0
              move.w      #VALUES-1,d7
.add:
              add.w       (a0)+,d0
              dbf         d7,.add
              rts

;==============================================================================
              SECTION     copper_list,DATA_C
;==============================================================================
copper_list:
              dc.w        DIWSTRT,$2c81,DIWSTOP,$2cc1,BPLCON0,$0200
              dc.w        COLOR00,COLOR_IDLE
              dc.l        COPPER_HALT
