;==============================================================================
; The sprites: small pictures over the picture
;
; A sprite is 16 pixels wide, with 3 colors, and as high as you want. The DMA
; reads two words of each sprite at the start of each line, and the chips add it
; to the picture when the beam reaches its position. The stars behind are never
; changed: nothing to erase, nothing to draw again.
;
; In "Inside the Amiga": on the lines of a sprite, its DMA reads 2 words before
; the bitplane. On the other lines, these slots are free. Below, the sprites in
; memory: the two words of the line, and the bits that make the color of the pixel.
;==============================================================================
              INCLUDE     "include/example.i"

HEIGHT        = 16                                       ; of a sprite
STARS         = 90

              XDEF        sprites_example
              XREF        wait_frame,stop_asked,write_pointer,screen_memory,sine
              SECTION     code,CODE
;==============================================================================
sprites_example:
              lea         screen_memory,a0               ; stars: some bits, here and there
              moveq       #1,d0
              moveq       #STARS-1,d7
.star:
              mulu        #25173,d0                      ; next random number
              add.w       #13849,d0
              move.w      d0,d1
              mulu        #PLANE_BYTES*256,d1
              swap        d1                             ; byte, in the bitplane
              bset        d7,(a0,d1.w)
              dbf         d7,.star

              lea         planes,a0
              move.l      #screen_memory,d0
              bsr         write_pointer
              lea         sprites,a0                     ; the DMA always reads the 8 sprites:
              moveq       #8-1,d7                        ; an empty one for those that are not used
.empty:
              move.l      #no_sprite,d0
              bsr         write_pointer
              dbf         d7,.empty
              lea         sprites,a0
              move.l      #sprite_1,d0                   ; sprite 0
              bsr         write_pointer
              addq.l      #8,a0
              move.l      #sprite_2,d0                   ; sprite 2: the sprite 1 has the same colors as the 0
              bsr         write_pointer
              moveq       #0,d4
              bsr.s       move_sprites

              move.l      #copper_list,COP1LC(a5)
              move.w      d0,COPJMP1(a5)
              bsr         wait_frame
              move.w      #$83a0,DMACON(a5)              ; bitplanes, copper and sprites
.loop:
              bsr         wait_frame
              bsr.s       move_sprites
              bsr         stop_asked
              beq.s       .loop
              rts

move_sprites:
              addq.w      #2,d4
              lea         sine,a1
              lea         sprite_1,a0
              moveq       #0,d0
              bsr.s       move_sprite
              lea         sprite_2,a0
              move.w      #220,d0                        ; the second one follows
; a0: sprite, d0: angle, after d4
move_sprite:
              add.w       d4,d0
              and.w       #$1fe,d0
              move.w      (a1,d0.w),d1
              muls        #120,d1
              lsl.l       #2,d1
              swap        d1
              add.w       #$81+152,d1                    ; x
              add.w       d0,d0
              and.w       #$1fe,d0
              move.w      (a1,d0.w),d2
              muls        #40,d2
              lsl.l       #2,d2
              swap        d2
              add.w       #$2c+110,d2                    ; y

; The position is in the two first words of the sprite
              move.b      d2,(a0)                        ; first line
              add.w       #HEIGHT,d2
              move.b      d2,2(a0)                       ; line after the last one
              moveq       #0,d2
              lsr.w       #1,d1
              addx.w      d2,d2                          ; x: last bit
              move.b      d1,1(a0)                       ; x / 2
              move.b      d2,3(a0)
              rts

;==============================================================================
              SECTION     copper_list,DATA_C
;==============================================================================
copper_list:
              DISPLAY     1
planes:
              dc.w        BPL1PTH,0,BPL1PTL,0
sprites:
POINTER       SET         SPR0PT
              REPT        8
              dc.w        POINTER,0,POINTER+2,0
POINTER       SET         POINTER+4
              ENDR
              dc.w        COLOR00,$003,COLOR01,$99b
              dc.w        COLOR17,$a30,COLOR18,$f82,COLOR19,$fe8 ; colors of the sprites 0 and 1
              dc.w        COLOR21,$05a,COLOR22,$2ae,COLOR23,$cff ; colors of the sprites 2 and 3
              dc.l        COPPER_HALT

; Position (2 words), 2 words for each line, then 2 words to stop.
; The 2 bits of a pixel are its color: 01 the border, 10 the face, 11 the eyes and the mouth
FACE          MACRO
              dc.w        0,0
              dc.w        %0000011111100000,%0000000000000000
              dc.w        %0001100000011000,%0000011111100000
              dc.w        %0010000000000100,%0001111111111000
              dc.w        %0100000000000010,%0011111111111100
              dc.w        %0100110000110010,%0011111111111100
              dc.w        %1000110000110001,%0111111111111110
              dc.w        %1000110000110001,%0111111111111110
              dc.w        %1000000000000001,%0111111111111110
              dc.w        %1000000000000001,%0111111111111110
              dc.w        %1001000000001001,%0111111111111110
              dc.w        %1000100000010001,%0111111111111110
              dc.w        %0100011111100010,%0011111111111100
              dc.w        %0100000000000010,%0011111111111100
              dc.w        %0010000000000100,%0001111111111000
              dc.w        %0001100000011000,%0000011111100000
              dc.w        %0000011111100000,%0000000000000000
              dc.w        0,0
              ENDM
sprite_1:
              FACE
sprite_2:
              FACE
no_sprite:
              dc.w        0,0
