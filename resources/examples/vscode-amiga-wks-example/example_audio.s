;==============================================================================
; The sound: the DMA reads it, the CPU only chooses the notes
;
; The sound is a wave of 32 numbers, in memory. The chips play it again and again:
; the DMA reads 2 numbers when they are needed, at the start of a line. A short
; period gives a high note: the CPU changes it every 12 pictures.
; The picture shows the wave, its color changes with the note.
;
; In "Inside the Amiga": look at the Audio row. The DMA only reads one word every
; few lines: the music takes almost nothing from the other chips.
;==============================================================================
              INCLUDE     "include/example.i"

WAVE_BYTES    = 32
NOTES         = 16
SPEED         = 12                                       ; pictures for a note

              XDEF        audio_example
              XREF        wait_frame,stop_asked,write_pointer,screen_memory
              SECTION     code,CODE
;==============================================================================
audio_example:
              bsr         draw_wave
              lea         planes,a0
              move.l      #screen_memory,d0
              bsr         write_pointer

              move.l      #wave,AUD0LC(a5)               ; address
              move.w      #WAVE_BYTES/2,AUD0LEN(a5)      ; length, in words
              move.w      #428,AUD0PER(a5)               ; time between two numbers
              move.w      #0,AUD0VOL(a5)
              move.l      #copper_list,COP1LC(a5)
              move.w      d0,COPJMP1(a5)
              bsr         wait_frame
              move.w      #$8381,DMACON(a5)              ; bitplanes, copper and audio channel 0
              moveq       #0,d4                          ; note
              moveq       #0,d5                          ; pictures before the next one
.loop:
              bsr         wait_frame
              bsr.s       play
              bsr         stop_asked
              beq.s       .loop
              move.w      #0,AUD0VOL(a5)
              rts

play:
              subq.w      #1,d5
              bpl.s       .volume
              moveq       #SPEED-1,d5
              lea         notes,a0
              movem.w     (a0,d4.w),d0-d1
              move.w      d0,AUD0PER(a5)
              move.w      d1,COLOR01(a5)
              addq.w      #4,d4
              and.w       #(NOTES*4)-1,d4
.volume:
              move.w      d5,d0                          ; the sound fades: 44 to 0
              lsl.w       #2,d0
              move.w      d0,AUD0VOL(a5)
              rts

; One column of 8 pixels for each number
draw_wave:
              lea         wave,a0
              lea         screen_memory+(128*PLANE_BYTES)+4,a1 ; middle of the screen
              moveq       #WAVE_BYTES-1,d7
.column:
              move.b      (a0)+,d0
              ext.w       d0
              asr.w       #1,d0                          ; height
              move.w      #-PLANE_BYTES,d1               ; up
              tst.w       d0
              bpl.s       .draw
              neg.w       d0
              neg.w       d1                             ; down
.draw:
              move.l      a1,a2
.pixel:
              move.b      #$7e,(a2)
              add.w       d1,a2
              dbf         d0,.pixel
              addq.l      #1,a1
              dbf         d7,.column
              rts

;==============================================================================
              SECTION     tables,DATA
;==============================================================================
notes:                                                   ; period, color
              dc.w        428,$e54,339,$eb4,285,$5c6,339,$eb4
              dc.w        428,$e54,339,$eb4,285,$5c6,214,$4bf
              dc.w        508,$c4a,428,$e54,339,$eb4,428,$e54
              dc.w        571,$86e,453,$e7a,381,$ec4,285,$5c6

;==============================================================================
              SECTION     copper_list,DATA_C
;==============================================================================
copper_list:
              DISPLAY     1
planes:
              dc.w        BPL1PTH,0,BPL1PTL,0
              dc.w        COLOR00,$112
              dc.l        COPPER_HALT

wave:                                                    ; two sines: 32 numbers from -128 to 127
              dc.b        0,40,71,88,89,78,62,47,42,47,62,78,89,88,71,40
              dc.b        0,-40,-71,-88,-89,-78,-62,-47,-42,-47,-62,-78,-89,-88,-71,-40
