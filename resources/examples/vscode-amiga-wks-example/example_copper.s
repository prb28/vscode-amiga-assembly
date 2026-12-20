;==============================================================================
; The Copper: a small processor that follows the beam
;
; It only knows 3 instructions: WAIT for a position of the beam, MOVE a value to
; a register of the chips, and SKIP. Its program is the copper list, below.
; There is no bitplane here: all the picture is made with one color, COLOR00,
; changed at the right moment. The CPU only moves the white bar.
;
; In "Inside the Amiga": look at the Copper wake up when the beam reaches the
; position, and at the color of the beam that changes just after.
;==============================================================================
              INCLUDE     "include/example.i"

BAR_TOP       = $d0                                      ; first line of the area of the bar
BAR_HEIGHT    = 8

; Waits for a line, and changes the color. \1: line, \2: color
COLOR_LINE    MACRO
              dc.w        ((\1)<<8)+$01,$fffe,COLOR00,\2
              ENDM

              XDEF        copper_example
              XREF        wait_frame,stop_asked,sine
              SECTION     code,CODE
;==============================================================================
copper_example:
              move.l      #copper_list,COP1LC(a5)
              move.w      d0,COPJMP1(a5)                 ; any write starts the list
              bsr         wait_frame
              move.w      #$8280,DMACON(a5)              ; the copper, and nothing else
              moveq       #0,d4
.loop:
              bsr         wait_frame                     ; the copper starts its list again
              bsr.s       move_bar
              bsr         stop_asked
              beq.s       .loop
              rts

; The CPU changes the lines of the two WAIT of the bar
move_bar:
              addq.w      #4,d4
              and.w       #$1fe,d4
              lea         sine,a0
              move.w      (a0,d4.w),d0
              muls        #14,d0
              lsl.l       #2,d0
              swap        d0                             ; -14 to 14
              add.w       #BAR_TOP+16,d0
              move.b      d0,bar_start
              add.w       #BAR_HEIGHT,d0
              move.b      d0,bar_stop
              rts

;==============================================================================
              SECTION     copper_list,DATA_C
;==============================================================================
copper_list:
              dc.w        DIWSTRT,$2c81,DIWSTOP,$2cc1,BPLCON0,$0200
              dc.w        COLOR00,$014

; 1. One color every 8 lines
              COLOR_LINE  $38,$025
              COLOR_LINE  $40,$136
              COLOR_LINE  $48,$247
              COLOR_LINE  $50,$458
              COLOR_LINE  $58,$668
              COLOR_LINE  $60,$877
              COLOR_LINE  $68,$a76
              COLOR_LINE  $70,$c75
              COLOR_LINE  $78,$e84
              COLOR_LINE  $80,$f93
              COLOR_LINE  $88,$fb4
              COLOR_LINE  $90,$000

; 2. Three colors in the same line: the second number of a WAIT is the position
;    in the line, in slots
LINE          SET         $a0
              REPT        32
              dc.w        (LINE<<8)+$41,$fffe,COLOR00,$06c
              dc.w        (LINE<<8)+$71,$fffe,COLOR00,$eee
              dc.w        (LINE<<8)+$a1,$fffe,COLOR00,$e42
              dc.w        (LINE<<8)+$d1,$fffe,COLOR00,$000
LINE          SET         LINE+1
              ENDR

; 3. The bar: the CPU changes the lines of the two WAIT in the middle
              COLOR_LINE  BAR_TOP-4,$222
bar_start:
              COLOR_LINE  BAR_TOP,$fff
bar_stop:
              COLOR_LINE  BAR_TOP+BAR_HEIGHT,$222
              COLOR_LINE  $fc,$000

              dc.l        COPPER_HALT                    ; a position that never comes
