;==============================================================================
; Examples for the Amiga 500 (OCS, PAL), to see how the machine works
;
; This file is the menu. Each example has its own file:
;   1  example_copper.s     the Copper changes a color at a position of the beam
;   2  example_bitplanes.s  the bits of 3 bitplanes make 8 colors
;   3  example_sprites.s    sprites move over a picture, without changing it
;   4  example_blitter.s    the blitter erases and copies a ball
;   5  example_parallel.s   the CPU works while the blitter copies
;   6  example_audio.s      the DMA plays a sound
;   7  example_demo.s       all of this together, with an interrupt
;
; To look inside: start an example, then run the command "Amiga Assembly:
; Profile a frame" of VS Code, and choose "Inside the Amiga" in the profile.
;==============================================================================
              INCLUDE     "include/example.i"
              INCLUDE     "exec/exec_lib.i"
              INCLUDE     "graphics/graphics_lib.i"

; Example to run without the menu (1 to 7). 0: menu
              IFND        START
START         = 0
              ENDC

CHOICES       = 8                                        ; 7 examples, and quit
FIRST_ROW     = 6                                        ; row of text of the first choice, then one out of 2
KEY_RETURN    = $44
KEY_ESC       = $45
KEY_UP        = $4c
KEY_DOWN      = $4d

              XDEF        wait_frame,wait_line,stop_asked,write_pointer
              XDEF        screen_memory,vector_base,sine
              XREF        copper_example,bitplanes_example,sprites_example
              XREF        blitter_example,parallel_example,audio_example,demo_example

              SECTION     code,CODE
;==============================================================================
start:
              movem.l     d0-a6,-(sp)
              move.l      4.w,a6                         ; execbase
              bsr         system_off
              moveq       #START,d0
              bne.s       .run
.menu:
              bsr.s       choose
              cmp.w       #CHOICES,d0
              beq.s       .quit
.run:
              bsr.s       run_example
              IF          START=0
              bra.s       .menu
              ENDC
.quit:
              bsr         system_on
              movem.l     (sp)+,d0-a6
              moveq       #0,d0
              rts

; d0: number of the example, from 1
run_example:
              move.w      d0,-(sp)
              bsr         display_off
              move.w      (sp)+,d0
              lsl.w       #2,d0
              lea         examples,a0
              move.l      -4(a0,d0.w),a0
              jsr         (a0)
              bra         display_off

;==============================================================================
; The menu: text in one bitplane, the copper colors the line of the choice
;==============================================================================
; -> d0: choice, from 1 to CHOICES
choose:
              bsr         display_off
              bsr         print_menu
              lea         menu_planes,a0
              move.l      #screen_memory,d0
              bsr         write_pointer
              move.b      JOY0DAT(a5),mouse_y
              move.l      #menu_copper,COP1LC(a5)
              move.w      d0,COPJMP1(a5)
              bsr         wait_frame
              move.w      #$8380,DMACON(a5)              ; bitplanes and copper
.loop:
              bsr         wait_frame
              bsr.s       show_choice
              bsr.s       move_choice
              btst        #CIAB_GAMEPORT0,CIAA+ciapra    ; left button
              beq.s       .chosen
              bsr         read_key
              cmp.b       #KEY_ESC,d0
              beq.s       .escape
              cmp.b       #KEY_RETURN,d0
              beq.s       .chosen
              cmp.b       #KEY_UP,d0
              beq.s       .up
              cmp.b       #KEY_DOWN,d0
              beq.s       .down
              tst.b       d0                             ; keys 1 to 8
              beq.s       .loop
              cmp.b       #CHOICES,d0
              bhi.s       .loop
              subq.b      #1,d0
              move.w      d0,choice
.chosen:
              move.w      choice,d0
              addq.w      #1,d0
              rts
.escape:
              moveq       #CHOICES,d0
              rts
.up:
              moveq       #-1,d0
              bsr.s       add_choice
              bra.s       .loop
.down:
              moveq       #1,d0
              bsr.s       add_choice
              bra.s       .loop

; The copper waits for the lines of the choice: the CPU only changes their numbers
show_choice:
              move.w      choice,d0
              lsl.w       #4,d0                          ; 16 lines for each
              add.w       #$2c+(FIRST_ROW*8)-4,d0
              move.b      d0,menu_bar
              add.w       #15,d0
              move.b      d0,menu_bar_end
              rts

; The mouse counts its moves in JOY0DAT: 12 steps change the choice
move_choice:
              move.b      JOY0DAT(a5),d1
              move.b      d1,d0
              sub.b       mouse_y,d0
              ext.w       d0
              ext.l       d0
              divs        #12,d0
              tst.w       d0
              beq.s       end_choice
              move.b      d1,mouse_y
; d0: number to add
add_choice:
              add.w       choice,d0
              bpl.s       .not_first
              moveq       #0,d0
.not_first:
              cmp.w       #CHOICES,d0
              blo.s       .not_last
              moveq       #CHOICES-1,d0
.not_last:
              move.w      d0,choice
end_choice:
              rts

; Uses the characters of the font of the ROM. In the text, 10: next line, 0: end
print_menu:
              lea         menu_text,a0
              lea         screen_memory,a1
              move.l      font,a2
              move.l      34(a2),a3                      ; tf_CharData
              move.l      40(a2),a4                      ; tf_CharLoc
              move.w      38(a2),d4                      ; tf_Modulo
              moveq       #0,d3
              move.b      32(a2),d3                      ; tf_LoChar
.line:
              move.l      a1,a2
.char:
              moveq       #0,d0
              move.b      (a0)+,d0
              beq.s       .end
              cmp.b       #10,d0
              beq.s       .next_line
              sub.w       d3,d0
              lsl.w       #2,d0
              move.w      (a4,d0.w),d0                   ; position in pixels
              lsr.w       #3,d0
              lea         (a3,d0.w),a6
              move.l      a2,d5
              moveq       #8-1,d1
.row:
              move.b      (a6),(a2)
              add.w       d4,a6
              lea         PLANE_BYTES(a2),a2
              dbf         d1,.row
              move.l      d5,a2
              addq.l      #1,a2
              bra.s       .char
.next_line:
              lea         PLANE_BYTES*8(a1),a1
              bra.s       .line
.end:
              rts

;==============================================================================
; Shared by the examples
;==============================================================================
; The beam starts a new picture: the chips set the bit 5 of INTREQ
wait_frame:
              move.w      #$0020,INTREQ(a5)
.wait:
              btst        #5,INTREQR+1(a5)
              beq.s       .wait
              rts

; d0: line, from 1 to 255
wait_line:
              cmp.b       VHPOSR(a5),d0
              bne.s       wait_line
              rts

; d0: address, a0: 2 moves of a copper list (high word, low word) -> a0: next moves
write_pointer:
              swap        d0
              move.w      d0,2(a0)
              swap        d0
              move.w      d0,6(a0)
              addq.l      #8,a0
              rts

; Back to the menu? (bne: yes)
stop_asked:
              btst        #CIAB_GAMEPORT0,CIAA+ciapra    ; left button
              beq.s       .yes
              bsr.s       read_key
              cmp.b       #KEY_ESC,d0
              beq.s       .yes
              moveq       #0,d0
              rts
.yes:
              moveq       #1,d0
              rts

; -> d0: code of the key pressed, 0: none. Codes of the keys of the Amiga: 1 to 8 are the digits
read_key:
              moveq       #0,d0
              move.b      CIAA+ciasdr,d0
              cmp.b       last_key,d0
              beq.s       .none
              move.b      d0,last_key
              or.b        #$40,CIAA+ciacra               ; tells the keyboard that the code is read...
              moveq       #3-1,d2
.wait:
              move.b      VHPOSR(a5),d1                  ; ...for 2 lines at least
.same:
              cmp.b       VHPOSR(a5),d1
              beq.s       .same
              dbf         d2,.wait
              and.b       #$bf,CIAA+ciacra
              not.b       d0
              ror.b       #1,d0
              bpl.s       .end                           ; bit 7: the key is released
.none:
              moveq       #0,d0
.end:
              rts

; Stops all the chips, clears the memory of the screens, and waits until the button is released
display_off:
              lea         CUSTOM,a5
              btst        #CIAB_GAMEPORT0,CIAA+ciapra
              beq.s       display_off
              WAITBLIT
              move.w      #$7fff,INTENA(a5)
              move.w      #$7fff,DMACON(a5)
              move.w      #$7fff,INTREQ(a5)
              moveq       #0,d0
              move.w      d0,COLOR00(a5)
              lea         SPR0CTL(a5),a0                 ; hides the sprites
              moveq       #8-1,d7
.sprite:
              move.w      d0,(a0)
              addq.l      #8,a0
              dbf         d7,.sprite
              lea         screen_memory,a0
              move.w      #(SCREEN_MEMORY/4)-1,d7
.clear:
              move.l      d0,(a0)+
              dbf         d7,.clear
              rts

;==============================================================================
; System
;==============================================================================
; a6: execbase
system_off:
              lea         graphics_name,a1
              jsr         _LVOOldOpenLibrary(a6)
              move.l      d0,graphics_base
              move.l      d0,a6
              lea         font_attributes,a0
              jsr         _LVOOpenFont(a6)
              move.l      d0,font
              move.l      4.w,a6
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
              move.b      CIAA+ciasdr,last_key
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
              move.l      font,a1
              jsr         _LVOCloseFont(a6)
              move.l      a6,a1
              move.l      4.w,a6
              jsr         _LVOCloseLibrary(a6)
              jsr         _LVOPermit(a6)
              rts

;==============================================================================
              SECTION     tables,DATA
;==============================================================================
examples:
              dc.l        copper_example,bitplanes_example,sprites_example
              dc.l        blitter_example,parallel_example,audio_example,demo_example

font_attributes:
              dc.l        font_name
              dc.w        8                              ; height
              dc.b        0,1                            ; style, in ROM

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

graphics_name:
              dc.b        "graphics.library",0
font_name:
              dc.b        "topaz.font",0
menu_text:
              dc.b        10,10
              dc.b        "  INSIDE THE AMIGA",10,10,10,10
              dc.b        "  1  Copper      colors follow the beam",10,10
              dc.b        "  2  Bitplanes   3 planes, 8 colors",10,10
              dc.b        "  3  Sprites     over the picture",10,10
              dc.b        "  4  Blitter     copies a ball",10,10
              dc.b        "  5  Parallel    CPU and blitter",10,10
              dc.b        "  6  Audio       sound without the CPU",10,10
              dc.b        "  7  Complete    all together",10,10
              dc.b        "  8  Quit",10,10,10,10
              dc.b        "  Keys 1 to 8, or mouse and left button",10,10
              dc.b        "  In an example: left button or Esc",10
              dc.b        "  to come back to this menu",0
              EVEN

;==============================================================================
              SECTION     copper_list,DATA_C
;==============================================================================
menu_copper:
              DISPLAY     1
menu_planes:
              dc.w        BPL1PTH,0,BPL1PTL,0
              dc.w        COLOR00,$013,COLOR01,$eee
menu_bar:
              dc.w        $0001,$fffe,COLOR00,$05a       ; line of the choice
menu_bar_end:
              dc.w        $0001,$fffe,COLOR00,$013
              dc.l        COPPER_HALT

;==============================================================================
              SECTION     variables,BSS
;==============================================================================
graphics_base: ds.l       1
font:          ds.l       1
vector_base:   ds.l       1
saved_vector:  ds.l       1
saved_dmacon:  ds.w       1
saved_intena:  ds.w       1
choice:        ds.w       1
mouse_y:       ds.b       1
last_key:      ds.b       1

;==============================================================================
              SECTION     screens,BSS_C
;==============================================================================
screen_memory: ds.b       SCREEN_MEMORY
