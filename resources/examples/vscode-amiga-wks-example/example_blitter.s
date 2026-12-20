;==============================================================================
; The blitter: it copies blocks of memory, without the CPU
;
; For each picture, two blits: the first erases the ball at its old place, the
; second copies it at the new place. The CPU only writes the addresses and the
; size in the registers: the blitter starts when BLTSIZE is written, and works
; alone. The CPU must wait for its end before it changes the registers again.
;
; In "Inside the Amiga": the two blits are done at the top of the picture, before
; the beam is on the screen. "Blit start" goes to the write of BLTSIZE. Then the
; blitter and the CPU use the bus in turn, until "Blit end". Below, the blit in
; memory: the source and the destination, word by word. Click on the ball in the
; picture to see which blit has written its pixels.
;==============================================================================
              INCLUDE     "include/example.i"

DEPTH         = 3
ROW_BYTES     = PLANE_BYTES*DEPTH                        ; a line of the 3 bitplanes, one after the other
BALL_HEIGHT   = 32
BALL_WORDS    = 3                                        ; 32 pixels, and 16 more to shift them
BALL_SIZE     = ((BALL_HEIGHT*DEPTH)<<6)+BALL_WORDS

              XDEF        blitter_example
              XREF        wait_frame,stop_asked,write_pointer,screen_memory,sine
              XREF        ball                           ; image, in example_demo.s
              SECTION     code,CODE
;==============================================================================
blitter_example:
              lea         planes,a0
              move.l      #screen_memory,d3
              moveq       #DEPTH-1,d7
.plane:
              move.l      d3,d0
              bsr         write_pointer
              add.l       #PLANE_BYTES,d3
              dbf         d7,.plane
              move.l      #screen_memory,ball_place
              moveq       #0,d4

              move.l      #copper_list,COP1LC(a5)
              move.w      d0,COPJMP1(a5)
              bsr         wait_frame
              move.w      #$83c0,DMACON(a5)              ; bitplanes, copper and blitter
.loop:
              bsr         wait_frame
              bsr.s       erase_ball
              bsr.s       move_ball                      ; the CPU computes while the blitter erases
              bsr         copy_ball
              bsr         stop_asked
              beq.s       .loop
              rts

; Writes zeros: only the destination, D, is used
erase_ball:
              WAITBLIT
              move.w      #$0100,BLTCON0(a5)             ; D = 0
              move.w      #0,BLTCON1(a5)
              move.w      #PLANE_BYTES-(BALL_WORDS*2),BLTDMOD(a5) ; from the end of a line to the next one
              move.l      ball_place,BLTDPT(a5)
              move.w      #BALL_SIZE,BLTSIZE(a5)         ; go!
              rts

; -> ball_place: address of the first word, d5: pixels to shift
move_ball:
              addq.w      #2,d4
              lea         sine,a1
              move.w      d4,d0
              and.w       #$1fe,d0
              move.w      (a1,d0.w),d1
              muls        #140,d1
              lsl.l       #2,d1
              swap        d1
              add.w       #144,d1                        ; x
              move.w      d4,d0
              add.w       d0,d0
              add.w       #128,d0
              and.w       #$1fe,d0
              move.w      (a1,d0.w),d2
              muls        #90,d2
              lsl.l       #2,d2
              swap        d2
              add.w       #112,d2                        ; y

              mulu        #ROW_BYTES,d2
              add.l       #screen_memory,d2
              move.w      d1,d5
              lsr.w       #4,d1                          ; word
              add.w       d1,d1
              ext.l       d1
              add.l       d1,d2
              move.l      d2,ball_place
              and.w       #15,d5                         ; pixels in the word
              rts

; The source is A, the destination is D: D = A
copy_ball:
              ror.w       #4,d5                          ; shift of A: 4 high bits of BLTCON0
              or.w        #$09f0,d5
              WAITBLIT                                   ; the ball must be erased
              move.w      d5,BLTCON0(a5)
              move.w      #0,BLTCON1(a5)
              move.l      #$ffff0000,BLTAFWM(a5)         ; the third word is only for the shift
              move.w      #-2,BLTAMOD(a5)
              move.w      #PLANE_BYTES-(BALL_WORDS*2),BLTDMOD(a5)
              move.l      #ball,BLTAPT(a5)
              move.l      ball_place,BLTDPT(a5)
              move.w      #BALL_SIZE,BLTSIZE(a5)         ; go!
              rts

;==============================================================================
              SECTION     copper_list,DATA_C
;==============================================================================
copper_list:
              dc.w        DIWSTRT,$2c81,DIWSTOP,$2cc1,DDFSTRT,$0038,DDFSTOP,$00d0
              dc.w        BPLCON0,(DEPTH<<12)+$200,BPLCON1,0,BPLCON2,$24
              dc.w        BPL1MOD,ROW_BYTES-PLANE_BYTES,BPL2MOD,ROW_BYTES-PLANE_BYTES
planes:
              dc.w        BPL1PTH,0,BPL1PTL,0
              dc.w        BPL1PTH+4,0,BPL1PTL+4,0
              dc.w        BPL1PTH+8,0,BPL1PTL+8,0
              dc.w        COLOR00,$123,COLOR01,$eef,COLOR02,$302,COLOR03,$603
              dc.w        COLOR04,$914,COLOR05,$c36,COLOR06,$f69,COLOR07,$fde
              dc.l        COPPER_HALT

;==============================================================================
              SECTION     variables,BSS
;==============================================================================
ball_place:   ds.l       1
