;==============================================================================
; The bitplanes: how bits become colors
;
; The picture is made of 3 bitplanes. Each has one bit for each pixel: the 3 bits
; of a pixel are the number of its color, from 0 to 7. Here, each bitplane is a
; disc, red, green or blue: the other colors are where the discs meet.
;
; The discs are drawn once. Then the CPU only changes the address of each
; bitplane: the DMA reads the picture from another line, and the disc moves.
;
; In "Inside the Amiga": on each line, the DMA reads a word of each bitplane in
; turn, just before the beam shows them. Below, the bitplanes in memory: follow
; the word that is shown, and the bits that make the color of the pixel.
;==============================================================================
              INCLUDE     "include/example.i"

PLANE_HEIGHT  = 320                                      ; 64 lines more than the screen, to move
PLANE_SIZE    = PLANE_BYTES*PLANE_HEIGHT
RADIUS        = 60

              XDEF        bitplanes_example
              XREF        wait_frame,stop_asked,write_pointer,screen_memory,sine
              SECTION     code,CODE
;==============================================================================
bitplanes_example:
              lea         screen_memory,a0
              move.w      #160,d0                        ; x
              move.w      #125,d1                        ; y
              bsr         draw_disc
              lea         screen_memory+PLANE_SIZE,a0
              move.w      #125,d0
              move.w      #190,d1
              bsr         draw_disc
              lea         screen_memory+(PLANE_SIZE*2),a0
              move.w      #195,d0
              move.w      #190,d1
              bsr         draw_disc
              moveq       #0,d4
              bsr.s       move_planes

              move.l      #copper_list,COP1LC(a5)
              move.w      d0,COPJMP1(a5)
              bsr         wait_frame
              move.w      #$8380,DMACON(a5)              ; bitplanes and copper
.loop:
              bsr         wait_frame
              bsr.s       move_planes
              bsr         stop_asked
              beq.s       .loop
              rts

; Changes the 3 addresses in the copper list, that writes them before the picture starts
move_planes:
              addq.w      #4,d4
              lea         planes,a0
              lea         sine,a1
              move.l      #screen_memory,d3
              move.w      d4,d5
              moveq       #3-1,d7
.plane:
              and.w       #$1fe,d5
              move.w      (a1,d5.w),d0
              muls        #30,d0
              lsl.l       #2,d0
              swap        d0
              add.w       #32,d0                         ; first line shown: 2 to 62
              mulu        #PLANE_BYTES,d0
              add.l       d3,d0
              bsr         write_pointer
              add.l       #PLANE_SIZE,d3
              add.w       #170,d5                        ; a third of a turn
              dbf         d7,.plane
              rts

; One bit for each pixel. a0: bitplane, d0: x, d1: y
draw_disc:
              move.w      #-RADIUS,d2                    ; line, from the center
.line:
              move.w      d2,d5
              muls        d5,d5
              move.w      #-RADIUS,d3                    ; column, from the center
.pixel:
              move.w      d3,d6
              muls        d6,d6
              add.l       d5,d6
              cmp.l       #RADIUS*RADIUS,d6
              bhi.s       .outside
              move.w      d1,d6
              add.w       d2,d6
              mulu        #PLANE_BYTES,d6
              lea         (a0,d6.l),a1
              move.w      d0,d6
              add.w       d3,d6
              move.w      d6,d7
              lsr.w       #3,d7                          ; byte
              not.w       d6                             ; bit: 7 is the pixel on the left
              bset        d6,(a1,d7.w)
.outside:
              addq.w      #1,d3
              cmp.w       #RADIUS,d3
              ble.s       .pixel
              addq.w      #1,d2
              cmp.w       #RADIUS,d2
              ble.s       .line
              rts

;==============================================================================
              SECTION     copper_list,DATA_C
;==============================================================================
copper_list:
              DISPLAY     3
planes:
              dc.w        BPL1PTH,0,BPL1PTL,0            ; the CPU writes the addresses
              dc.w        BPL1PTH+4,0,BPL1PTL+4,0
              dc.w        BPL1PTH+8,0,BPL1PTL+8,0
                                                         ; bits of the planes 3, 2 and 1
              dc.w        COLOR00,$112                   ; 000
              dc.w        COLOR01,$e33                   ; 001
              dc.w        COLOR02,$3c4                   ; 010
              dc.w        COLOR03,$fd3                   ; 011
              dc.w        COLOR04,$35e                   ; 100
              dc.w        COLOR05,$e4e                   ; 101
              dc.w        COLOR06,$3de                   ; 110
              dc.w        COLOR07,$fff                   ; 111
              dc.l        COPPER_HALT
