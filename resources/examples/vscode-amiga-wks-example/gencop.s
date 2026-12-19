;==============================================================================
; A small Amiga 500 demo (OCS, PAL), to try the debugger and the profiler
;
;  - 320x256 screen, 3 interleaved bitplanes, double buffer
;  - blitter: screen clear, balls (cookie-cut), cube (lines)
;  - CPU    : stars, 3D rotation, color bars of the copper list
;  - 8 hardware sprites, music on 3 audio channels (DMA)
;  - vertical blank interrupt: sprites and music
;
; Left mouse button: exit
;==============================================================================
              INCDIR      "include"
              INCLUDE     "hw.i"
              INCLUDE     "funcdef.i"
              INCLUDE     "exec/exec_lib.i"
              INCLUDE     "graphics/graphics_lib.i"
              INCLUDE     "hardware/cia.i"

; To try: profile a frame, set it to 1, and compare the line of the mulu in
; draw_stars. The wait for the blitter, at the start of this routine, costs a
; lot more!
FAST_STARS    = 0                                        ; 0: mulu, 1: table

;---------- Constants ----------
WIDTH         = 320
HEIGHT        = 256
DEPTH         = 3
PLANE_BYTES   = WIDTH/8                                  ; a line of a bitplane
ROW_BYTES     = PLANE_BYTES*DEPTH                        ; a line of the 3 bitplanes
SCREEN_SIZE   = ROW_BYTES*HEIGHT

BOBS          = 6
BOB_HEIGHT    = 32
STARS         = 48
BAR_LINES     = 128                                      ; lines of the copper gradient
BAR_TOP       = $50
SPRITE_HEIGHT = 16
SPRITE_BYTES  = 4+(SPRITE_HEIGHT*4)+4

AUDIO         = $0a0                                     ; 16 bytes for each channel
CIAA          = $bfe001
COLORS        = $180
SPRITE_PTRS   = $120
BITPLANE_PTRS = $0e0

WAITBLIT      MACRO
              tst.w       DMACONR(a5)                    ; bug of the first Agnus
.blit\@:
              btst        #6,DMACONR(a5)
              bne.s       .blit\@
              ENDM

              SECTION     code,CODE
;==============================================================================
start:
              movem.l     d0-a6,-(sp)
              move.l      4.w,a6                         ; execbase
              bsr         system_off
              bsr         init_copper
              bsr         init_sprites
              bsr         init_audio
              bsr         init_display

main_loop:
              bsr         wait_vbl
              bsr         swap_screens
              bsr         clear_screen                   ; the blitter works...
              bsr         update_copper                  ; ...during these computations
              bsr         rotate_cube
              bsr         draw_stars
              bsr         draw_cube
              bsr         draw_bobs
              addq.w      #1,frame
              btst        #CIAB_GAMEPORT0,CIAA+ciapra
              bne.s       main_loop

              bsr         system_on
              movem.l     (sp)+,d0-a6
              moveq       #0,d0
              rts

;---------- Waits for the start of a new frame ----------
wait_vbl:
              lea         vbl_flag(pc),a0
              clr.w       (a0)
.wait:
              tst.w       (a0)
              beq.s       .wait
              rts

;---------- Shows the finished screen, the other one becomes the screen to draw ----------
; The copper reads the pointers at line $2b: there is enough time to change
; them after the vertical blank.
swap_screens:
              movem.l     draw_screen,d0-d1
              exg         d0,d1
              movem.l     d0-d1,draw_screen
              move.l      d1,d0                          ; screen to show
              move.l      copper_planes,a0
              moveq       #DEPTH-1,d7
.plane:
              swap        d0
              move.w      d0,2(a0)
              swap        d0
              move.w      d0,6(a0)
              add.l       #PLANE_BYTES,d0
              addq.l      #8,a0
              dbf         d7,.plane
              rts

;---------- Clears the screen to draw (channel D only) ----------
clear_screen:
              lea         CUSTOM,a5
              WAITBLIT
              move.l      #$01000000,BLTCON0(a5)
              move.w      #0,BLTDMOD(a5)
              move.l      draw_screen,BLTDPT(a5)
              move.w      #((HEIGHT*DEPTH)<<6)+(PLANE_BYTES/2),BLTSIZE(a5)
              rts

;---------- Gradient and two bars in the copper list ----------
update_copper:
              lea         line_colors,a0                 ; 1. background
              lea         gradient,a1
              moveq       #(BAR_LINES/2)-1,d7
.background:
              move.l      (a1)+,(a0)+
              dbf         d7,.background

              lea         sine,a2                        ; 2. bars
              lea         bar1,a1
              move.w      frame,d0
              bsr.s       add_bar
              lea         bar2,a1
              move.w      frame,d0
              add.w       d0,d0
              add.w       #90,d0
              bsr.s       add_bar

              lea         line_colors,a0                 ; 3. copy to chip memory
              move.l      copper_lines,a1
              moveq       #(BAR_LINES/4)-1,d7
.copy:
              move.w      (a0)+,(a1)
              move.w      (a0)+,8(a1)
              move.w      (a0)+,16(a1)
              move.w      (a0)+,24(a1)
              lea         32(a1),a1
              dbf         d7,.copy
              rts

; d0: angle, a1: 16 colors, a2: sine
add_bar:
              and.w       #$ff,d0
              add.w       d0,d0
              move.w      (a2,d0.w),d0
              muls        #(BAR_LINES-16)/2,d0
              lsl.l       #2,d0
              swap        d0
              add.w       #(BAR_LINES-16)/2,d0
              add.w       d0,d0
              lea         line_colors,a0
              add.w       d0,a0
              movem.l     (a1),d0-d6/a3
              movem.l     d0-d6/a3,(a0)
              rts

;---------- Rotation and projection of the 8 points ----------
rotate_cube:
              lea         sine,a2
              lea         64*2(a2),a3                    ; cosine
              move.w      frame,d0
              move.w      d0,d1
              add.w       d1,d1
              and.w       #$ff,d0
              and.w       #$ff,d1
              add.w       d0,d0
              add.w       d1,d1
              move.w      (a2,d0.w),d4                   ; sin a
              move.w      (a3,d0.w),d5                   ; cos a
              move.w      (a2,d1.w),a4                   ; sin b
              move.w      (a3,d1.w),a6                   ; cos b
              lea         cube_points,a0
              lea         cube_screen,a1
              moveq       #8-1,d7
.point:
              movem.w     (a0)+,d0-d2                    ; x, y, z
; x' = x cos a - z sin a , z' = x sin a + z cos a
              move.w      d0,d3
              move.w      d2,d6
              muls        d5,d0
              muls        d4,d6
              sub.l       d6,d0
              muls        d4,d3
              muls        d5,d2
              add.l       d3,d2
              lsl.l       #2,d0
              lsl.l       #2,d2
              swap        d0                             ; x'
              swap        d2                             ; z'
; y' = y cos b - z' sin b , z" = y sin b + z' cos b
              move.w      d4,-(sp)
              move.w      d1,d3
              move.w      d2,d6
              move.w      a6,d4
              muls        d4,d1
              muls        d4,d2
              move.w      a4,d4
              muls        d4,d6
              muls        d4,d3
              move.w      (sp)+,d4
              sub.l       d6,d1
              add.l       d3,d2
              lsl.l       #2,d1
              lsl.l       #2,d2
              swap        d1                             ; y'
              swap        d2                             ; z"
; perspective
              add.w       #256,d2
              ext.l       d0
              ext.l       d1
              asl.l       #8,d0
              asl.l       #8,d1
              divs        d2,d0
              divs        d2,d1
              add.w       #WIDTH/2,d0
              add.w       #HEIGHT/2,d1
              move.w      d0,(a1)+
              move.w      d1,(a1)+
              dbf         d7,.point
              rts

;---------- Stars: one pixel for each star, with the CPU ----------
draw_stars:
              lea         CUSTOM,a5
              WAITBLIT                                   ; end of the clear
              lea         stars,a0
              move.l      draw_screen,a1
              lea         row_offsets,a2
              moveq       #STARS-1,d7
.star:
              movem.w     (a0),d0-d2                     ; x, y, speed
              sub.w       d2,d0
              bpl.s       .visible
              add.w       #WIDTH,d0
.visible:
              move.w      d0,(a0)
              IF          FAST_STARS
              add.w       d1,d1
              move.w      (a2,d1.w),d1
              ELSE
              mulu        #ROW_BYTES,d1
              ENDC
              move.w      d0,d3
              lsr.w       #3,d3
              add.w       d3,d1
              not.w       d0
              bset        d0,(a1,d1.w)
              addq.l      #6,a0
              dbf         d7,.star
              rts

;---------- The 12 edges of the cube ----------
draw_cube:
              lea         CUSTOM,a5
              lea         cube_edges,a2
              lea         cube_screen,a3
              WAITBLIT                                   ; registres communs
              move.l      #-1,BLTAFWM(a5)
              move.w      #$8000,BLTADAT(a5)
              move.w      #$ffff,BLTBDAT(a5)
              move.w      #ROW_BYTES,BLTCMOD(a5)
              move.w      #ROW_BYTES,BLTDMOD(a5)
              moveq       #12-1,d7
.edge:
              move.w      (a2)+,d4
              move.w      (a2)+,d5
              movem.w     (a3,d4.w),d0-d1
              movem.w     (a3,d5.w),d2-d3
              bsr.s       draw_line
              dbf         d7,.edge
              rts

; Blitter line in the first bitplane: (d0,d1) - (d2,d3), a5: CUSTOM
draw_line:
              move.l      draw_screen,a0
              sub.w       d0,d2                          ; dx
              sub.w       d1,d3                          ; dy
              mulu        #ROW_BYTES,d1
              add.l       d1,a0
              move.w      d0,d4
              lsr.w       #3,d4
              and.w       #$fffe,d4
              add.w       d4,a0                          ; first word
              ror.w       #4,d0
              and.w       #$f000,d0
              or.w        #$0bca,d0                      ; BLTCON0

              moveq       #0,d4                          ; octant
              tst.w       d2
              bpl.s       .dx_positive
              neg.w       d2
              addq.w      #4,d4
.dx_positive:
              tst.w       d3
              bpl.s       .dy_positive
              neg.w       d3
              addq.w      #2,d4
.dy_positive:
              cmp.w       d3,d2
              bge.s       .x_major
              exg         d2,d3
              addq.w      #1,d4
.x_major:                                                ; d2: long side, d3: short side
              move.b      octants(pc,d4.w),d4
              ext.w       d4
              add.w       d3,d3
              move.w      d3,d5
              sub.w       d2,d5                          ; 2*short - long
              bpl.s       .positive
              or.w        #$40,d4                        ; SIGN
.positive:
              add.w       d3,d3                          ; 4*short
              add.w       d5,d5                          ; 4*short - 2*long
              move.w      d5,d6
              sub.w       d2,d6
              sub.w       d2,d6                          ; 4*short - 4*long
              addq.w      #1,d2
              lsl.w       #6,d2
              addq.w      #2,d2
              WAITBLIT
              move.w      d0,BLTCON0(a5)
              move.w      d4,BLTCON1(a5)
              move.w      d3,BLTBMOD(a5)
              move.w      d6,BLTAMOD(a5)
              move.w      d5,BLTAPTL(a5)
              move.l      a0,BLTCPT(a5)
              move.l      a0,BLTDPT(a5)
              move.w      d2,BLTSIZE(a5)
              rts

; index: dx<0 (4), dy<0 (2), |dy|>|dx| (1)
octants:
              dc.b        $11,$01,$19,$05,$15,$09,$1d,$0d

;---------- Balls: cookie-cut, channels A, B, C and D ----------
draw_bobs:
              lea         CUSTOM,a5
              lea         sine,a2
              move.w      frame,d6
              WAITBLIT                                   ; registres communs
              move.l      #$ffff0000,BLTAFWM(a5)
              move.w      #-2,BLTAMOD(a5)
              move.w      #-2,BLTBMOD(a5)
              move.w      #PLANE_BYTES-6,BLTCMOD(a5)
              move.w      #PLANE_BYTES-6,BLTDMOD(a5)
              moveq       #BOBS-1,d7
.bob:
              bsr.s       bob_position
              bsr.s       draw_bob
              add.w       #15,d6                         ; next ball
              dbf         d7,.bob
              rts

; d6: angle, a2: sine -> d0: x, d1: y
bob_position:
              move.w      d6,d0
              and.w       #$ff,d0
              add.w       d0,d0
              move.w      (a2,d0.w),d0
              muls        #140,d0
              lsl.l       #2,d0
              swap        d0
              add.w       #(WIDTH-32)/2,d0
              move.w      d6,d1
              add.w       d1,d1
              add.w       #64,d1
              and.w       #$ff,d1
              add.w       d1,d1
              move.w      (a2,d1.w),d1
              muls        #100,d1
              lsl.l       #2,d1
              swap        d1
              add.w       #(HEIGHT-BOB_HEIGHT)/2,d1
              rts

; d0: x, d1: y, a5: CUSTOM
draw_bob:
              move.l      draw_screen,a0
              mulu        #ROW_BYTES,d1
              add.l       d1,a0
              move.w      d0,d2
              lsr.w       #3,d2
              and.w       #$fffe,d2
              add.w       d2,a0
              ror.w       #4,d0
              and.w       #$f000,d0                      ; shift
              move.w      d0,d2
              or.w        #$0fca,d0
              WAITBLIT
              move.w      d0,BLTCON0(a5)
              move.w      d2,BLTCON1(a5)
              move.l      #ball_mask,BLTAPT(a5)
              move.l      #ball,BLTBPT(a5)
              move.l      a0,BLTCPT(a5)
              move.l      a0,BLTDPT(a5)
              move.w      #((BOB_HEIGHT*DEPTH)<<6)+3,BLTSIZE(a5)
              rts

;==============================================================================
; Vertical blank interrupt
;==============================================================================
vbl_interrupt:
              movem.l     d0-a6,-(sp)
              lea         CUSTOM,a5
              btst        #5,INTREQR+1(a5)
              beq.s       .end
              bsr.s       move_sprites                   ; before line 25
              bsr         play_music
              addq.w      #1,vbl_count
              st          vbl_flag
              move.w      #$0020,INTREQ(a5)
              move.w      #$0020,INTREQ(a5)              ; twice: A4000
.end:
              movem.l     (sp)+,d0-a6
              rte

;---------- Control words of the 8 sprites ----------
move_sprites:
              lea         sprites,a0
              lea         sine,a2
              move.w      vbl_count,d6
              moveq       #8-1,d7
.sprite:
              move.w      d6,d0
              add.w       d0,d0
              and.w       #$ff,d0
              add.w       d0,d0
              move.w      (a2,d0.w),d0
              muls        #130,d0
              lsl.l       #2,d0
              swap        d0
              add.w       #$81+152,d0                    ; x
              move.w      d6,d1
              and.w       #$ff,d1
              add.w       d1,d1
              move.w      (a2,d1.w),d1
              muls        #100,d1
              lsl.l       #2,d1
              swap        d1
              add.w       #$2c+120,d1                    ; y
              moveq       #0,d2
              move.w      d1,d3
              add.w       #SPRITE_HEIGHT,d3              ; end y
              btst        #8,d1
              beq.s       .start_low
              or.w        #4,d2
.start_low:
              btst        #8,d3
              beq.s       .stop_low
              or.w        #2,d2
.stop_low:
              lsr.w       #1,d0
              bcc.s       .even
              or.w        #1,d2
.even:
              move.b      d1,(a0)
              move.b      d0,1(a0)
              move.b      d3,2(a0)
              move.b      d2,3(a0)
              lea         SPRITE_BYTES(a0),a0
              add.w       #9,d6
              dbf         d7,.sprite
              rts

;---------- A note every 8 frames, with a decreasing volume ----------
play_music:
              lea         CUSTOM+AUDIO,a1
              lea         music_state(pc),a2
              subq.w      #1,(a2)
              bpl.s       .volume
              move.w      #8-1,(a2)
              move.w      2(a2),d0
              lea         music,a0
              add.w       d0,a0
              addq.w      #6,d0
              cmp.w       #music_end-music,d0
              blo.s       .no_loop
              moveq       #0,d0
.no_loop:
              move.w      d0,2(a2)
              move.w      (a0)+,$06(a1)                  ; AUDxPER
              move.w      (a0)+,$16(a1)
              move.w      (a0)+,$26(a1)
.volume:
              move.w      (a2),d0                        ; 7 to 0
              move.w      d0,d1
              add.w       #24,d1
              move.w      d1,$08(a1)                     ; AUDxVOL
              add.w       d0,d0
              move.w      d0,$18(a1)
              addq.w      #8,d0
              move.w      d0,$28(a1)
              rts

music_state:
              dc.w        0,0                            ; wait, position
vbl_flag:
              dc.w        0

;==============================================================================
; Initialization
;==============================================================================
init_copper:
              lea         copper_list,a0
              move.l      #$01fc0000,(a0)+               ; FMODE: AGA compatibility
              move.l      #(DIWSTRT<<16)+$2c81,(a0)+
              move.l      #(DIWSTOP<<16)+$2cc1,(a0)+
              move.l      #(DDFSTRT<<16)+$0038,(a0)+
              move.l      #(DDFSTOP<<16)+$00d0,(a0)+
              move.l      #(BPLCON0<<16)+(DEPTH<<12)+$200,(a0)+
              move.l      #BPLCON1<<16,(a0)+
              move.l      #(BPLCON2<<16)+$24,(a0)+       ; sprites in front
              move.l      #(BPL1MOD<<16)+(ROW_BYTES-PLANE_BYTES),(a0)+
              move.l      #((BPL1MOD+2)<<16)+(ROW_BYTES-PLANE_BYTES),(a0)+

              lea         palette,a1                     ; colors
              move.w      #COLORS,d0
              moveq       #32-1,d7
.color:
              move.w      d0,(a0)+
              move.w      (a1)+,(a0)+
              addq.w      #2,d0
              dbf         d7,.color

              move.l      #sprites,d0                    ; sprite pointers
              move.w      #SPRITE_PTRS,d1
              moveq       #8-1,d7
.sprite:
              swap        d0
              move.w      d1,(a0)+
              move.w      d0,(a0)+
              swap        d0
              addq.w      #2,d1
              move.w      d1,(a0)+
              move.w      d0,(a0)+
              addq.w      #2,d1
              add.l       #SPRITE_BYTES,d0
              dbf         d7,.sprite

              move.l      #$2b01fffe,(a0)+               ; bitplane pointers
              move.l      a0,copper_planes
              move.w      #BITPLANE_PTRS,d1
              moveq       #(DEPTH*2)-1,d7
.plane:
              move.w      d1,(a0)+
              clr.w       (a0)+
              addq.w      #2,d1
              dbf         d7,.plane

              move.w      #(BAR_TOP<<8)+1,d0             ; one color for each line
              lea         6(a0),a1
              move.l      a1,copper_lines
              move.w      #BAR_LINES-1,d7
.line:
              move.w      d0,(a0)+
              move.w      #$fffe,(a0)+
              move.w      #COLORS,(a0)+
              clr.w       (a0)+
              add.w       #$100,d0
              dbf         d7,.line
              move.w      d0,(a0)+
              move.w      #$fffe,(a0)+
              move.l      #(COLORS<<16)+$318,(a0)+
              move.l      #COPPER_HALT,(a0)+

              lea         row_offsets,a0                 ; table of y * ROW_BYTES
              moveq       #0,d0
              move.w      #HEIGHT-1,d7
.offset:
              move.w      d0,(a0)+
              add.w       #ROW_BYTES,d0
              dbf         d7,.offset
              rts

init_sprites:
              lea         sprites,a0
              moveq       #8-1,d7
.sprite:
              clr.l       (a0)+
              lea         sprite_image,a1
              moveq       #SPRITE_HEIGHT-1,d6
.line:
              move.l      (a1)+,(a0)+
              dbf         d6,.line
              clr.l       (a0)+
              dbf         d7,.sprite
              rts

init_audio:
              lea         CUSTOM+AUDIO,a1
              move.l      #wave_bass,(a1)                ; AUDxLC
              move.l      #wave_lead,$10(a1)
              move.l      #wave_soft,$20(a1)
              moveq       #16,d0                         ; 32 bytes
              move.w      d0,$04(a1)                     ; AUDxLEN
              move.w      d0,$14(a1)
              move.w      d0,$24(a1)
              move.w      #500,d0
              move.w      d0,$06(a1)
              move.w      d0,$16(a1)
              move.w      d0,$26(a1)
              moveq       #0,d0
              move.w      d0,$08(a1)
              move.w      d0,$18(a1)
              move.w      d0,$28(a1)
              rts

init_display:
              lea         CUSTOM,a5
              move.l      #screen_1,draw_screen
              move.l      #screen_2,show_screen
              bsr         swap_screens
              move.l      vector_base,a0
              move.l      #vbl_interrupt,$6c(a0)
              move.l      #copper_list,COP1LC(a5)
              move.w      d0,COPJMP1(a5)
              move.w      #$83e7,DMACON(a5)              ; bitplanes, copper, blitter, sprites, audio 0-2
              move.w      #$c020,INTENA(a5)
              rts

;==============================================================================
; System
;==============================================================================
; a6: execbase
system_off:
              lea         graphics_name(pc),a1
              jsr         _LVOOldOpenLibrary(a6)
              move.l      d0,graphics_base
              jsr         _LVOForbid(a6)
              move.l      graphics_base,a6
              jsr         _LVOOwnBlitter(a6)
              jsr         _LVOWaitBlit(a6)
              move.l      4.w,a6
              btst        #0,297(a6)                     ; 68010 or better?
              beq.s       .no_vbr
              lea         read_vbr(pc),a5
              jsr         _LVOSupervisor(a6)
              move.l      d0,vector_base
.no_vbr:
              lea         CUSTOM,a5
              move.w      DMACONR(a5),saved_dmacon
              move.w      INTENAR(a5),saved_intena
              move.w      #$7fff,INTENA(a5)
              move.w      #$7fff,INTREQ(a5)
              move.w      #$7fff,DMACON(a5)
              move.l      vector_base,a0
              move.l      $6c(a0),saved_vector
              rts

read_vbr:
              dc.w        $4e7a,$0801                    ; movec vbr,d0
              rte

system_on:
              lea         CUSTOM,a5
              WAITBLIT
              move.w      #$7fff,INTENA(a5)
              move.w      #$7fff,INTREQ(a5)
              move.w      #$7fff,DMACON(a5)
              move.l      vector_base,a0
              move.l      saved_vector,$6c(a0)
              move.l      graphics_base,a6
              move.l      38(a6),COP1LC(a5)
              move.w      d0,COPJMP1(a5)
              move.w      saved_dmacon,d0
              or.w        #$8000,d0
              move.w      d0,DMACON(a5)
              move.w      saved_intena,d0
              or.w        #$8000,d0
              move.w      d0,INTENA(a5)
              jsr         _LVODisownBlitter(a6)
              move.l      a6,a1
              move.l      4.w,a6
              jsr         _LVOCloseLibrary(a6)
              jsr         _LVOPermit(a6)
              rts

graphics_name:
              dc.b        "graphics.library",0
              EVEN

;==============================================================================
              SECTION     tables,DATA
;==============================================================================
; 256 values * 16384, and 64 more for the cosine
sine:
              dc.w        $0000,$0192,$0324,$04b5,$0646,$07d6,$0964,$0af1
              dc.w        $0c7c,$0e06,$0f8d,$1112,$1294,$1413,$1590,$1709
              dc.w        $187e,$19ef,$1b5d,$1cc6,$1e2b,$1f8c,$20e7,$223d
              dc.w        $238e,$24da,$2620,$2760,$289a,$29ce,$2afb,$2c21
              dc.w        $2d41,$2e5a,$2f6c,$3076,$3179,$3274,$3368,$3453
              dc.w        $3537,$3612,$36e5,$37b0,$3871,$392b,$39db,$3a82
              dc.w        $3b21,$3bb6,$3c42,$3cc5,$3d3f,$3daf,$3e15,$3e72
              dc.w        $3ec5,$3f0f,$3f4f,$3f85,$3fb1,$3fd4,$3fec,$3ffb
              dc.w        $4000,$3ffb,$3fec,$3fd4,$3fb1,$3f85,$3f4f,$3f0f
              dc.w        $3ec5,$3e72,$3e15,$3daf,$3d3f,$3cc5,$3c42,$3bb6
              dc.w        $3b21,$3a82,$39db,$392b,$3871,$37b0,$36e5,$3612
              dc.w        $3537,$3453,$3368,$3274,$3179,$3076,$2f6c,$2e5a
              dc.w        $2d41,$2c21,$2afb,$29ce,$289a,$2760,$2620,$24da
              dc.w        $238e,$223d,$20e7,$1f8c,$1e2b,$1cc6,$1b5d,$19ef
              dc.w        $187e,$1709,$1590,$1413,$1294,$1112,$0f8d,$0e06
              dc.w        $0c7c,$0af1,$0964,$07d6,$0646,$04b5,$0324,$0192
              dc.w        $0000,$fe6e,$fcdc,$fb4b,$f9ba,$f82a,$f69c,$f50f
              dc.w        $f384,$f1fa,$f073,$eeee,$ed6c,$ebed,$ea70,$e8f7
              dc.w        $e782,$e611,$e4a3,$e33a,$e1d5,$e074,$df19,$ddc3
              dc.w        $dc72,$db26,$d9e0,$d8a0,$d766,$d632,$d505,$d3df
              dc.w        $d2bf,$d1a6,$d094,$cf8a,$ce87,$cd8c,$cc98,$cbad
              dc.w        $cac9,$c9ee,$c91b,$c850,$c78f,$c6d5,$c625,$c57e
              dc.w        $c4df,$c44a,$c3be,$c33b,$c2c1,$c251,$c1eb,$c18e
              dc.w        $c13b,$c0f1,$c0b1,$c07b,$c04f,$c02c,$c014,$c005
              dc.w        $c000,$c005,$c014,$c02c,$c04f,$c07b,$c0b1,$c0f1
              dc.w        $c13b,$c18e,$c1eb,$c251,$c2c1,$c33b,$c3be,$c44a
              dc.w        $c4df,$c57e,$c625,$c6d5,$c78f,$c850,$c91b,$c9ee
              dc.w        $cac9,$cbad,$cc98,$cd8c,$ce87,$cf8a,$d094,$d1a6
              dc.w        $d2bf,$d3df,$d505,$d632,$d766,$d8a0,$d9e0,$db26
              dc.w        $dc72,$ddc3,$df19,$e074,$e1d5,$e33a,$e4a3,$e611
              dc.w        $e782,$e8f7,$ea70,$ebed,$ed6c,$eeee,$f073,$f1fa
              dc.w        $f384,$f50f,$f69c,$f82a,$f9ba,$fb4b,$fcdc,$fe6e
              dc.w        $0000,$0192,$0324,$04b5,$0646,$07d6,$0964,$0af1
              dc.w        $0c7c,$0e06,$0f8d,$1112,$1294,$1413,$1590,$1709
              dc.w        $187e,$19ef,$1b5d,$1cc6,$1e2b,$1f8c,$20e7,$223d
              dc.w        $238e,$24da,$2620,$2760,$289a,$29ce,$2afb,$2c21
              dc.w        $2d41,$2e5a,$2f6c,$3076,$3179,$3274,$3368,$3453
              dc.w        $3537,$3612,$36e5,$37b0,$3871,$392b,$39db,$3a82
              dc.w        $3b21,$3bb6,$3c42,$3cc5,$3d3f,$3daf,$3e15,$3e72
              dc.w        $3ec5,$3f0f,$3f4f,$3f85,$3fb1,$3fd4,$3fec,$3ffb

cube_points:
              dc.w        -50,-50,-50, 50,-50,-50, 50,50,-50, -50,50,-50
              dc.w        -50,-50,50, 50,-50,50, 50,50,50, -50,50,50
cube_edges:                                              ; points * 4
              dc.w        0,4, 4,8, 8,12, 12,0
              dc.w        16,20, 20,24, 24,28, 28,16
              dc.w        0,16, 4,20, 8,24, 12,28

stars:                                                   ; x, y, speed
              dc.w        302,78,1,130,27,2,63,38,3,246,178,1
              dc.w        96,243,2,244,101,3,294,196,1,4,62,2
              dc.w        204,198,3,111,57,1,107,169,2,132,184,3
              dc.w        90,123,1,289,237,2,188,34,3,33,69,1
              dc.w        20,123,2,259,169,3,102,251,1,116,114,2
              dc.w        33,83,3,162,185,1,94,224,2,111,6,3
              dc.w        199,121,1,186,209,2,193,99,3,169,20,1
              dc.w        181,122,2,217,21,3,252,138,1,33,45,2
              dc.w        173,33,3,214,4,1,35,188,2,298,201,3
              dc.w        15,129,1,271,51,2,112,226,3,173,196,1
              dc.w        55,49,2,83,203,3,176,142,1,123,116,2
              dc.w        88,198,3,203,170,1,283,34,2,139,102,3

palette:
              dc.w        $103,$eef,$302,$603,$914,$c36,$f69,$fde
              dc.w        0,0,0,0,0,0,0,0
              dc.w        0,$06a,$0ad,$eff, 0,$270,$4b2,$efc
              dc.w        0,$a60,$eb0,$ffd, 0,$72a,$a5e,$fef

gradient:
              dc.w        $0103,$0103,$0103,$0103,$0103,$0103,$0103,$0103
              dc.w        $0103,$0103,$0103,$0103,$0103,$0103,$0103,$0103
              dc.w        $0103,$0103,$0103,$0103,$0103,$0103,$0103,$0103
              dc.w        $0103,$0103,$0104,$0104,$0104,$0104,$0104,$0104
              dc.w        $0104,$0104,$0104,$0104,$0104,$0104,$0104,$0104
              dc.w        $0104,$0104,$0104,$0104,$0104,$0104,$0104,$0104
              dc.w        $0104,$0104,$0104,$0105,$0105,$0105,$0105,$0105
              dc.w        $0105,$0105,$0105,$0105,$0105,$0105,$0105,$0105
              dc.w        $0205,$0205,$0205,$0205,$0205,$0205,$0205,$0205
              dc.w        $0205,$0205,$0205,$0205,$0205,$0206,$0206,$0206
              dc.w        $0206,$0206,$0206,$0206,$0206,$0206,$0206,$0206
              dc.w        $0206,$0206,$0206,$0206,$0206,$0206,$0206,$0206
              dc.w        $0206,$0206,$0206,$0206,$0206,$0206,$0207,$0207
              dc.w        $0207,$0207,$0207,$0207,$0207,$0207,$0207,$0207
              dc.w        $0207,$0207,$0207,$0207,$0207,$0207,$0207,$0207
              dc.w        $0207,$0207,$0207,$0207,$0207,$0207,$0207,$0318
bar1:
              dc.w        $0100,$0420,$0730,$0940,$0b50,$0d60,$0e70,$0e70
              dc.w        $0e70,$0e70,$0d60,$0b50,$0940,$0730,$0420,$0100
bar2:
              dc.w        $0001,$0024,$0037,$0049,$005b,$006d,$007e,$007e
              dc.w        $007e,$007e,$006d,$005b,$0049,$0037,$0024,$0001

; periods of the 3 channels: bass, lead, chords
music:
              dc.w        1008,252,424,1008,212,504,1008,168,252,1008,126,336
              dc.w        1008,252,424,1008,212,504,1008,168,252,1008,126,336
              dc.w        1270,252,424,1270,212,504,1270,159,252,1270,126,317
              dc.w        1270,252,424,1270,212,504,1270,159,252,1270,126,317
              dc.w        847,283,424,847,212,566,847,168,283,847,141,336
              dc.w        847,283,424,847,212,566,847,168,283,847,141,336
              dc.w        1131,283,449,1131,224,566,1131,189,283,1131,141,377
              dc.w        1131,283,449,1131,224,566,1131,189,283,1131,141,377
music_end:

;==============================================================================
              SECTION     graphics,DATA_C
;==============================================================================
ball:                                                    ; 32x32, 3 interleaved bitplanes
              dc.l        $0002c000,$00050000,$0007e000,$00287800,$003f8000,$003ffc00
              dc.l        $00743400,$00ffc000,$00ffff00,$03fa1980,$03ffe1c0,$03fffe00
              dc.l        $07fd2cc0,$07ffd0e0,$07ffff00,$0ffe1a60,$0fffe070,$0fffff80
              dc.l        $1ffd2cd0,$1fffd0f8,$1fffff00,$1ffa1a60,$1fffe078,$1fffff80
              dc.l        $1ffc3cd0,$3fffc0fc,$3fffff00,$3ff85960,$3fffa17c,$3ffffe80
              dc.l        $1ff4b4d0,$7fff40fe,$7fffff00,$3fe969e0,$7ffe81fe,$7ffffe00
              dc.l        $1f52f2c0,$7ffd02fe,$7ffffd00,$2a85e1a0,$fffa01ff,$fffffe00
              dc.l        $950bc340,$7ff403ff,$fffffc00,$c0178780,$3fe807ff,$fffff800
              dc.l        $a0af0f00,$5f500fff,$fffff000,$d57e1e00,$2a801fff,$ffffe000
              dc.l        $7af43d00,$05003fff,$ffffc000,$3fe87a00,$00007ffe,$7fff8000
              dc.l        $1540f400,$0000fffe,$7fff0000,$4a05e800,$4005fffe,$3ffa0000
              dc.l        $202bd000,$202bfffc,$1fd40000,$355e8000,$355ffffc,$0aa00000
              dc.l        $1ffd0000,$1ffffff8,$00000000,$0fea0000,$1ffffff8,$00000000
              dc.l        $05500000,$0ffffff0,$00000000,$00000000,$07ffffe0,$00000000
              dc.l        $00000000,$03ffffc0,$00000000,$00000000,$00ffff00,$00000000
              dc.l        $00000000,$003ffc00,$00000000,$00000000,$0007e000,$00000000
ball_mask:
              dc.l        $0007e000,$0007e000,$0007e000,$003ffc00,$003ffc00,$003ffc00
              dc.l        $00ffff00,$00ffff00,$00ffff00,$03ffffc0,$03ffffc0,$03ffffc0
              dc.l        $07ffffe0,$07ffffe0,$07ffffe0,$0ffffff0,$0ffffff0,$0ffffff0
              dc.l        $1ffffff8,$1ffffff8,$1ffffff8,$1ffffff8,$1ffffff8,$1ffffff8
              dc.l        $3ffffffc,$3ffffffc,$3ffffffc,$3ffffffc,$3ffffffc,$3ffffffc
              dc.l        $7ffffffe,$7ffffffe,$7ffffffe,$7ffffffe,$7ffffffe,$7ffffffe
              dc.l        $7ffffffe,$7ffffffe,$7ffffffe,$ffffffff,$ffffffff,$ffffffff
              dc.l        $ffffffff,$ffffffff,$ffffffff,$ffffffff,$ffffffff,$ffffffff
              dc.l        $ffffffff,$ffffffff,$ffffffff,$ffffffff,$ffffffff,$ffffffff
              dc.l        $ffffffff,$ffffffff,$ffffffff,$7ffffffe,$7ffffffe,$7ffffffe
              dc.l        $7ffffffe,$7ffffffe,$7ffffffe,$7ffffffe,$7ffffffe,$7ffffffe
              dc.l        $3ffffffc,$3ffffffc,$3ffffffc,$3ffffffc,$3ffffffc,$3ffffffc
              dc.l        $1ffffff8,$1ffffff8,$1ffffff8,$1ffffff8,$1ffffff8,$1ffffff8
              dc.l        $0ffffff0,$0ffffff0,$0ffffff0,$07ffffe0,$07ffffe0,$07ffffe0
              dc.l        $03ffffc0,$03ffffc0,$03ffffc0,$00ffff00,$00ffff00,$00ffff00
              dc.l        $003ffc00,$003ffc00,$003ffc00,$0007e000,$0007e000,$0007e000
sprite_image:
              dc.w        $0180,$0000,$03c0,$0000,$0660,$0180,$0c30,$03c0
              dc.w        $1818,$07e0,$318c,$0ff0,$63c6,$1ff8,$c7e3,$3ffc
              dc.w        $c7e3,$3ffc,$63c6,$1ff8,$318c,$0ff0,$1818,$07e0
              dc.w        $0c30,$03c0,$0660,$0180,$03c0,$0000,$0180,$0000
wave_bass:
              dc.w        $645d,$5751,$4b44,$3e38,$322b,$251f,$1912,$0c06
              dc.w        $00fa,$f4ee,$e7e1,$dbd5,$cec8,$c2bc,$b5af,$a9a3
wave_lead:
              dc.w        $4646,$4646,$4646,$4646,$baba,$baba,$baba,$baba
              dc.w        $baba,$baba,$baba,$baba,$baba,$baba,$baba,$baba
wave_soft:
              dc.w        $8897,$a6b5,$c4d3,$e2f1,$000f,$1e2d,$3c4b,$5a69
              dc.w        $7869,$5a4b,$3c2d,$1e0f,$00f1,$e2d3,$c4b5,$a697

;==============================================================================
              SECTION     variables,BSS
;==============================================================================
draw_screen:   ds.l       1                              ; keep these two together
show_screen:   ds.l       1
copper_planes: ds.l       1
copper_lines:  ds.l       1
graphics_base: ds.l       1
vector_base:   ds.l       1
saved_vector:  ds.l       1
saved_dmacon:  ds.w       1
saved_intena:  ds.w       1
frame:         ds.w       1
vbl_count:     ds.w       1
cube_screen:   ds.w       8*2
line_colors:   ds.w       BAR_LINES
row_offsets:   ds.w       HEIGHT

;==============================================================================
              SECTION     screens,BSS_C
;==============================================================================
screen_1:      ds.b       SCREEN_SIZE
screen_2:      ds.b       SCREEN_SIZE
sprites:       ds.b       SPRITE_BYTES*8
copper_list:   ds.l       64+(BAR_LINES*2)+32
